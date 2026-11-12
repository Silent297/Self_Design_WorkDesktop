const { randomUUID, createHash } = require('node:crypto');
const { ServiceError, check, normalize, validateState, FIELDS, pick, canonical, hash, uuid } = require('../time/rules.cjs');

const clone = value => JSON.parse(JSON.stringify(value));
const digest = value => createHash('sha256').update(value).digest('hex');
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const groups = { course: 'courses', todo: 'todos', schedule: 'schedules' };
const present = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]));
const counts = state => Object.fromEntries(Object.entries(groups).map(([type, group]) => [type, state[group].length]));

// Portable snapshots contain business fields only, never local settings or approval/session history.
function portable(states, activeSemesterId) {
  const semesters = {};
  for (const state of states) {
    semesters[state.semester.id] = {
      settings: clone(pick(state.semester, FIELDS.semester)),
      ...Object.fromEntries(Object.entries(groups).map(([type, group]) => [group,
        state[group].map(item => ({ id: item.id, ...pick(item, FIELDS[type]) }))
          .sort((a, b) => a.id.localeCompare(b.id))])),
    };
    semesters[state.semester.id].settings.holidays.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  }
  return { formatVersion: 3, activeSemesterId, semesters };
}

function inspect(sourceText) {
  check(typeof sourceText === 'string' && Buffer.byteLength(sourceText) <= 8 * 1024 * 1024, 'Expected JSON text at most 8 MiB');
  let raw;
  try { raw = JSON.parse(sourceText.replace(/^\uFEFF/, '')); }
  catch { throw new ServiceError('VALIDATION_ERROR', 'Invalid JSON text'); }
  check(plain(raw), 'JSON root must be an object');
  const version = Object.hasOwn(raw, 'formatVersion') ? raw.formatVersion : raw.version ?? 1;
  check([1, 2, 3].includes(version), 'Unsupported import format');
  check(version !== 3 || raw.formatVersion === 3, 'Version 3 requires formatVersion');
  const report = { sourceVersion: version, unknownFields: [], excludedFields: [],
    fieldMap: { settings: version === 3 ? 'semester fields unchanged' : 'settings.semesterName -> semester.name',
      entities: 'business fields unchanged; missing legacy fields/defaults listed below',
      relations: 'schedule.todoId -> target todo ID via persisted per-semester mapping' },
    transformations: [], errors: [], semesters: [] };
  function known(value, allowed, at) {
    check(plain(value), `${at} must be an object`);
    for (const key of Object.keys(value)) if (!allowed.includes(key)) {
      report.unknownFields.push({ path: `${at}/${key}` });
    }
  }
  known(raw, version === 1 ? ['version', 'settings', 'courses', 'todos', 'schedules', 'ai']
    : version === 2 ? ['version', 'activeSemesterId', 'semesters', 'ai']
      : ['formatVersion', 'activeSemesterId', 'semesters'], '$');
  if (version < 3 && Object.hasOwn(raw, 'ai')) report.excludedFields.push('$/ai');
  // The raw source is deliberately not persisted: old data.json can contain plaintext AI credentials.
  const businessSource = Object.fromEntries(Object.entries(raw).filter(([key]) => key !== 'ai'));
  const businessHash = hash(businessSource);
  const entries = version === 1 ? [['legacy-v1', raw]] : Object.entries(raw.semesters ?? {});
  check(version === 1 || plain(raw.semesters), 'semesters must be an object');
  check(entries.length > 0 && entries.length <= 50, 'Expected 1-50 semesters');
  let entityCount = 0;
  const states = [];
  function record(at, before, after, reason) {
    if (canonical(before ?? null) !== canonical(after ?? null) || before === undefined) {
      report.transformations.push({ path: at, before: before ?? null, after, reason });
    }
  }
  for (const [sourceId, value] of entries) {
    const at = `$/semesters/${sourceId}`;
    try {
      if (version !== 1) uuid(sourceId);
      known(value, version === 1 ? ['version', 'settings', 'courses', 'todos', 'schedules', 'ai']
        : ['settings', 'courses', 'todos', 'schedules'], at);
      const settings = value.settings ?? {};
      known(settings, version === 3 ? FIELDS.semester
        : ['semesterName', 'firstWeekMonday', 'totalWeeks', 'holidays'], `${at}/settings`);
      if (Array.isArray(settings.holidays)) settings.holidays.forEach((h, i) => known(h, ['start', 'end'], `${at}/settings/holidays/${i}`));
      const settingsInput = version === 3 ? settings : {
        ...present(settings, ['firstWeekMonday', 'totalWeeks', 'holidays']),
        ...(Object.hasOwn(settings, 'semesterName') ? { name: settings.semesterName } : {}),
      };
      const semester = { id: version === 1 ? randomUUID() : sourceId, version: 1, ...normalize('semester', settingsInput) };
      for (const field of FIELDS.semester) {
        record(`${at}/settings/${field}`, settingsInput[field], semester[field], 'settings mapping/default/normalization');
      }
      const state = { semester, revision: 1, courses: [], todos: [], schedules: [], sourceId };
      const inputs = {};
      for (const [type, group] of Object.entries(groups)) {
        const items = value[group] ?? [];
        check(Array.isArray(items) && items.length <= (type === 'course' ? 500 : 2000), `Invalid ${group} collection`);
        entityCount += items.length;
        check(entityCount <= 10000, 'Import exceeds 10000 business entities');
        const seen = new Set();
        inputs[group] = items.map((item, index) => {
          known(item, ['id', ...FIELDS[type]], `${at}/${group}/${index}`);
          uuid(item.id);
          check(!seen.has(item.id.toLowerCase()), `Duplicate ${type} ID`);
          seen.add(item.id.toLowerCase());
          return { id: item.id, ...present(clone(item), FIELDS[type]) };
        });
      }
      if (version < 3) {
        for (const todo of inputs.todos) {
          if (todo.todoType == null) todo.todoType = todo.dueDate ? 'normal' : todo.category === 'project' ? 'routine' : 'undated';
          if (todo.importance == null) todo.importance = todo.important ? 5 : 3;
          const children = inputs.schedules.filter(s => s.todoId === todo.id);
          if (todo.done === true && children.length) {
            for (const child of children) if (!child.failed) child.done = true;
            todo.done = false;
          }
        }
        for (const type of new Set(inputs.todos.map(t => t.todoType))) {
          const group = inputs.todos.filter(t => t.todoType === type);
          if (group.some(t => t.order === undefined)) {
            const ordered = type === 'routine' ? group.slice().sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh')) : group;
            ordered.forEach((todo, i) => { todo.order = i; });
          }
        }
      }
      for (const [type, group] of Object.entries(groups)) {
        for (const [index, input] of inputs[group].entries()) {
          check(type !== 'schedule' || !(input.done === true && input.failed === true), 'A schedule cannot be both done and failed');
          const item = normalize(type, present(input, FIELDS[type]));
          for (const field of FIELDS[type]) {
            record(`${at}/${group}/${index}/${field}`, value[group][index][field], item[field], 'legacy migration/default/normalization');
          }
          state[group].push({ ...item, id: input.id, semesterId: semester.id, version: 1 });
        }
      }
      // Duplicate IDs across types would otherwise be ambiguous in the global entity clock.
      const ids = [semester.id, ...state.courses.map(c => c.id), ...state.todos.map(t => t.id), ...state.schedules.map(s => s.id)];
      check(new Set(ids.map(id => id.toLowerCase())).size === ids.length, 'IDs must be unique across entity types within a semester');
      validateState(state);
      states.push(state);
      report.semesters.push({ sourceId, name: semester.name, ...counts(state) });
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      report.errors.push({ path: at, code: error.code, message: error.message });
    }
  }
  let activeSourceId = version === 1 ? 'legacy-v1' : raw.activeSemesterId;
  if (!entries.some(([id]) => id === activeSourceId)) {
    const replacement = entries[0][0];
    record('$/activeSemesterId', activeSourceId, replacement, 'legacy missing/invalid active semester fallback');
    activeSourceId = replacement;
  }
  report.blocked = report.unknownFields.length > 0 || report.errors.length > 0;
  return { states, activeSourceId, businessHash, sourceHash: digest(sourceText),
    sourceBytes: Buffer.byteLength(sourceText), report };
}

module.exports = { inspect, portable, counts, groups, digest };
