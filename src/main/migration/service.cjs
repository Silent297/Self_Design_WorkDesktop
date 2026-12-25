const { randomUUID } = require('node:crypto');
const { check, fail, object, text, integer, uuid, canonical, hash, validateState } = require('../time/rules.cjs');
const { inspect, portable, groups, counts } = require('./format.cjs');

const clone = value => JSON.parse(JSON.stringify(value));

function createMigration({ store, notify, fault }) {
  const snapshot = () => ({ states: store.semesters(), activeSemesterId: store.active() });
  const planHash = (id, revision, plan, report, before) => hash({ id, revision, plan, report, before });
  function rowFor(id) {
    uuid(id);
    const row = store.db.prepare('SELECT * FROM migration_batches WHERE id=?').get(id);
    if (!row) fail('NOT_FOUND', 'Migration batch not found');
    const plan = JSON.parse(row.plan_json);
    const report = JSON.parse(row.report_json);
    const before = JSON.parse(row.snapshot_json);
    check(planHash(row.id, row.revision, plan, report, before) === row.content_hash, 'Migration snapshot integrity check failed');
    check(row.source_hash === plan.sourceHash && row.business_hash === plan.businessHash
      && row.source_name === plan.sourceName, 'Migration source metadata integrity check failed');
    const mappings = store.db.prepare('SELECT * FROM migration_id_map WHERE batch_id=?').all(id).map(m => ({
      sourceSemesterId: m.source_semester_id, entityType: m.entity_type,
      sourceId: m.source_id, targetId: m.target_id, remapped: m.source_id !== m.target_id,
    }));
    const sorted = values => values.map(canonical).sort();
    check(canonical(sorted(mappings)) === canonical(sorted(report.mappings ?? [])), 'Migration ID mapping integrity check failed');
    return { row, plan, report, before };
  }
  function bound(input, extra = []) {
    object(input, ['id', 'revision', 'contentHash', ...extra]);
    const value = rowFor(input.id);
    integer(input.revision, 1, Number.MAX_SAFE_INTEGER, 'revision');
    if (input.revision !== value.row.revision || input.contentHash !== value.row.content_hash) {
      fail('STALE_VERSION', 'Migration approval does not match the displayed snapshot');
    }
    return value;
  }
  function view({ row, plan, report, before }) {
    return { id: row.id, revision: row.revision, contentHash: row.content_hash, status: row.status,
      sourceName: row.source_name, sourceHash: row.source_hash, businessHash: row.business_hash,
      report, mode: plan.mode, target: plan.target ? portable(plan.target.states, plan.target.activeSemesterId) : null,
      before: portable(before.states, before.activeSemesterId),
      result: JSON.parse(row.result_json), undoResult: JSON.parse(row.undo_json) };
  }
  function currentBase(plan) {
    if (hash(snapshot()) !== plan.baseHash) fail('STALE_VERSION', 'Destination changed since migration preview');
  }
  const duplicate = businessHash => store.db.prepare(
    "SELECT id FROM migration_batches WHERE business_hash=? AND status IN ('applied','undone') LIMIT 1").get(businessHash);
  function announce(before, after, batchId) {
    for (const id of new Set([...before.states, ...after.states].map(s => s.semester.id))) {
      notify({ type: 'time.changed', semesterId: id,
        revision: after.states.find(s => s.semester.id === id)?.revision ?? null, changes: [], migrationId: batchId });
    }
    notify({ type: 'migration.changed', migrationId: batchId });
  }
  function replace(target) {
    check(!store.db.prepare('SELECT 1 FROM schedules WHERE timer_started_at IS NOT NULL LIMIT 1').get(),
      '请先暂停计时再更换数据');
    const desired = new Set(target.states.map(s => s.semester.id));
    for (const state of store.semesters()) if (!desired.has(state.semester.id)) store.persist(state, null);
    for (const state of clone(target.states)) {
      const exists = store.db.prepare('SELECT id FROM semesters WHERE id=?').get(state.semester.id);
      const before = exists ? store.load(state.semester.id) : null;
      if (canonical(before) !== canonical(state)) store.persist(before, state, { knownCompletion: false });
      fault('migration-after-semester', state.semester.id);
    }
    if (target.states.length === 0 && target.activeSemesterId === null) {
      store.db.prepare("DELETE FROM app_settings WHERE key='active_semester_id'").run();
    } else {
      check(desired.has(target.activeSemesterId), 'Migration active semester is missing');
      store.setActive(target.activeSemesterId);
    }
  }
  function compare(target) {
    const expected = portable(target.states, target.activeSemesterId);
    const actual = portable(store.semesters(), store.active());
    check(hash(expected) === hash(actual), 'Post-import field or relationship comparison failed');
    return { matched: true, expectedHash: hash(expected), actualHash: hash(actual),
      semesters: store.semesters().map(s => ({ id: s.semester.id, ...counts(s) })) };
  }
  return {
    preview(input) {
      object(input, ['sourceText', 'sourceName', 'mode', 'sourceSemesterId', 'allowDuplicate']);
      const sourceName = text(input.sourceName, 500, 'sourceName');
      check(['overwrite', 'as-new'].includes(input.mode), 'Select overwrite or as-new explicitly');
      check(input.allowDuplicate === undefined || typeof input.allowDuplicate === 'boolean', 'Invalid allowDuplicate');
      const parsed = inspect(input.sourceText);
      const before = snapshot();
      const report = parsed.report;
      report.sourceBytes = parsed.sourceBytes;
      report.sourceHash = parsed.sourceHash;
      report.businessHash = parsed.businessHash;
      report.backupKind = 'normalized-business-snapshot-in-sqlite';
      const prior = duplicate(parsed.businessHash);
      if (prior && !input.allowDuplicate) {
        report.errors.push({ code: 'DUPLICATE_SOURCE', migrationId: prior.id, message: 'This source was already imported; explicit override requires a new approval' });
        report.blocked = true;
      }
      let selected = parsed.states;
      if (input.mode === 'as-new') {
        check(input.sourceSemesterId !== undefined || parsed.report.semesters.length === 1,
          'Select sourceSemesterId for a multi-semester source');
        const sourceId = input.sourceSemesterId ?? parsed.states[0]?.sourceId;
        selected = parsed.states.filter(s => s.sourceId === sourceId);
        if (!report.blocked) check(selected.length === 1, 'Source semester not found');
      } else check(input.sourceSemesterId === undefined, 'overwrite always imports all semesters');
      const mappings = [];
      let target = null;
      if (!report.blocked) {
        const used = new Set(store.db.prepare('SELECT id FROM entity_versions').all().map(r => r.id.toLowerCase()));
        function allocate(sourceSemesterId, type, id, force = false) {
          let next = id;
          if (force || used.has(next.toLowerCase())) do { next = randomUUID(); } while (used.has(next.toLowerCase()));
          used.add(next.toLowerCase());
          mappings.push({ sourceSemesterId, entityType: type, sourceId: id, targetId: next, remapped: next !== id });
          return next;
        }
        const imported = selected.map(original => {
          const state = clone(original);
          const sourceId = state.sourceId;
          delete state.sourceId;
          state.semester.id = allocate(sourceId, 'semester', state.semester.id, input.mode === 'as-new');
          const courseMap = new Map(), todoMap = new Map(), scheduleMap = new Map();
          for (const [type, group] of Object.entries(groups)) for (const item of state[group]) {
            const oldId = item.id;
            item.id = allocate(sourceId, type, oldId);
            item.semesterId = state.semester.id;
            if (type === 'course') courseMap.set(oldId,item.id);
            if (type === 'todo') todoMap.set(oldId, item.id);
            if (type === 'schedule') scheduleMap.set(oldId, item.id);
          }
          for (const project of state.semester.projects) if (project.courseId) project.courseId=courseMap.get(project.courseId);
          for (const todo of state.todos) todo.dependsOn = (todo.dependsOn || []).map(id => todoMap.get(id));
          for (const schedule of state.schedules) {
            check(todoMap.has(schedule.todoId), 'Schedule relation is missing from the selected semester');
            schedule.todoId = todoMap.get(schedule.todoId);
            if (schedule.retryOf) schedule.retryOf = scheduleMap.get(schedule.retryOf);
            schedule.timerStartedAt = null;
          }
          validateState(state);
          return state;
        });
        const activeSource = input.mode === 'as-new' ? selected[0].sourceId : parsed.activeSourceId;
        const activeSemesterId = mappings.find(m => m.entityType === 'semester' && m.sourceSemesterId === activeSource)?.targetId;
        target = { states: input.mode === 'as-new' ? [...clone(before.states), ...imported] : imported, activeSemesterId };
        report.selectedSourceIds = selected.map(s => s.sourceId);
        report.destinationBefore = before.states.map(s => ({ id: s.semester.id, ...counts(s) }));
        report.destinationAfter = target.states.map(s => ({ id: s.semester.id, ...counts(s) }));
        report.mappings = mappings;
      }
      const id = randomUUID();
      const revision = 1;
      const plan = { mode: input.mode, allowDuplicate: input.allowDuplicate === true,
        baseHash: hash(before), sourceHash: parsed.sourceHash, businessHash: parsed.businessHash,
        sourceName, target, sourceSnapshot: report.blocked ? null : portable(parsed.states, parsed.states.find(s => s.sourceId === parsed.activeSourceId)?.semester.id) };
      const contentHash = planHash(id, revision, plan, report, before);
      store.db.prepare(`INSERT INTO migration_batches
        (id,revision,content_hash,status,source_hash,business_hash,source_name,plan_json,report_json,snapshot_json,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id, revision, contentHash, report.blocked ? 'blocked' : 'pending',
        parsed.sourceHash, parsed.businessHash, sourceName, canonical(plan), canonical(report), canonical(before), new Date().toISOString());
      for (const m of mappings) store.db.prepare('INSERT INTO migration_id_map VALUES(?,?,?,?,?)')
        .run(id, m.sourceSemesterId, m.entityType, m.sourceId, m.targetId);
      store.audit('user', 'migration.preview', 'migration', id);
      return view(rowFor(id));
    },
    get(input) {
      object(input, ['id']);
      return view(rowFor(input.id));
    },
    list(input) {
      object(input, []);
      return store.db.prepare('SELECT id,status,source_name,source_hash,created_at,applied_at FROM migration_batches ORDER BY rowid DESC').all()
        .map(row => ({ id: row.id, status: row.status, sourceName: row.source_name,
          sourceHash: row.source_hash, createdAt: row.created_at, appliedAt: row.applied_at }));
    },
    approve(input) {
      const value = bound(input);
      check(['pending', 'approved'].includes(value.row.status), 'Only an unexecuted valid migration can be approved');
      currentBase(value.plan);
      store.db.prepare("UPDATE migration_batches SET status='approved',approved_at=? WHERE id=?").run(new Date().toISOString(), input.id);
      store.audit('user', 'migration.approve', 'migration', input.id);
      return view(rowFor(input.id));
    },
    execute(input) {
      const value = bound(input, ['idempotencyKey']);
      const key = text(input.idempotencyKey, 200, 'idempotencyKey');
      const requestHash = hash({ id: input.id, revision: input.revision, contentHash: input.contentHash });
      const prior = store.db.prepare('SELECT * FROM migration_batches WHERE idempotency_key=?').get(key);
      if (prior) {
        if (prior.request_hash !== requestHash) fail('CONFLICT', 'Migration idempotency key belongs to another request');
        return JSON.parse(prior.result_json);
      }
      check(value.row.status === 'approved', 'Trusted approval is required before migration');
      currentBase(value.plan);
      if (!value.plan.allowDuplicate && duplicate(value.plan.businessHash)) fail('CONFLICT', 'Source was imported after preview; make a new preview');
      for (const m of value.report.mappings) {
        check(!store.db.prepare('SELECT id FROM entity_versions WHERE lower(id)=lower(?)').get(m.targetId),
          'A reserved import ID is no longer available');
      }
      replace(value.plan.target);
      fault('migration-before-compare', input.id);
      const comparison = compare(value.plan.target);
      const after = snapshot();
      const result = { migrationId: input.id, status: 'applied', comparison,
        activeSemesterId: after.activeSemesterId, mappings: value.report.mappings };
      store.db.prepare(`UPDATE migration_batches SET status='applied',applied_at=?,idempotency_key=?,
        request_hash=?,result_json=?,after_hash=? WHERE id=?`).run(new Date().toISOString(), key,
        requestHash, canonical(result), hash(after), input.id);
      store.audit('user', 'migration.apply', 'migration', input.id, value.before, after);
      announce(value.before, after, input.id);
      fault('migration-before-commit', input.id);
      return result;
    },
    undo(input) {
      object(input, ['id']);
      const value = rowFor(input.id);
      if (value.row.status === 'undone') return JSON.parse(value.row.undo_json);
      check(value.row.status === 'applied', 'Only an applied migration can be undone');
      const current = snapshot();
      if (hash(current) !== value.row.after_hash) fail('CONFLICT', 'Time data changed after import; refusing destructive rollback');
      replace(value.before);
      const comparison = compare(value.before);
      const after = snapshot();
      const result = { migrationId: input.id, status: 'undone', comparison };
      store.db.prepare("UPDATE migration_batches SET status='undone',undo_json=? WHERE id=?").run(canonical(result), input.id);
      store.audit('user', 'migration.undo', 'migration', input.id, current, after);
      announce(current, after, input.id);
      return result;
    },
    export(input) {
      object(input, ['semesterIds']);
      const all = store.semesters();
      check(all.length > 0, 'There are no semesters to export');
      let states = all;
      if (input.semesterIds !== undefined) {
        check(Array.isArray(input.semesterIds) && input.semesterIds.length > 0, 'Select at least one semester');
        const ids = input.semesterIds.map(uuid);
        check(new Set(ids).size === ids.length, 'Duplicate export semester');
        states = ids.map(id => { const state = all.find(s => s.semester.id === id); check(state, 'Export semester not found'); return state; });
      }
      const active = states.some(s => s.semester.id === store.active()) ? store.active() : states[0].semester.id;
      // Exports are snapshots, never resume an imported stopwatch.
      const now = Date.now();
      for (const state of states) for (const s of state.schedules) {
        if (s.timerStartedAt) {
          s.actualSeconds += Math.max(0, Math.floor((now - s.timerStartedAt) / 1000));
          s.timerStartedAt = null;
        }
      }
      const data = portable(states, active);
      return { formatVersion: 3, data, text: JSON.stringify(data, null, 2), contentHash: hash(data) };
    },
  };
}

module.exports = { createMigration };
