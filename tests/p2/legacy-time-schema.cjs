// Recreate the v6 tables only inside synthetic migration fixtures.
function removeTimeTracking(db) {
  db.exec(`
    ALTER TABLE semesters DROP COLUMN projects_json;
    DELETE FROM schema_migrations WHERE version=9;
    ALTER TABLE semesters DROP COLUMN preferences_json;
    ALTER TABLE todos DROP COLUMN planning_json;
    DELETE FROM schema_migrations WHERE version=8;
    ALTER TABLE todos DROP COLUMN progress_percent;
    ALTER TABLE schedules DROP COLUMN actual_seconds;
    ALTER TABLE schedules DROP COLUMN timer_started_at;
    ALTER TABLE schedules DROP COLUMN locked;
    ALTER TABLE schedules DROP COLUMN retry_of;
    DELETE FROM schema_migrations WHERE version=7;
    PRAGMA user_version=6;
  `);
}

module.exports = { removeTimeTracking };
