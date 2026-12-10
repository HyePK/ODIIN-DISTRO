const fs=require('fs');
const assert=require('assert');
const root=fs.readFileSync('index.html','utf8');
const admin=fs.readFileSync('admin/index.html','utf8');
const artistJs=fs.readFileSync('assets/doctor-odiin.js','utf8');
const adminJs=fs.readFileSync('assets/admin-doctor-odiin.js','utf8');
const migration=fs.readFileSync('supabase/migrations/20261018152000_doctor_odiin_delivery_health.sql','utf8');

assert(root.includes('data-panel="doctor"'),'Artist dashboard must expose DOCTOR ODIIN');
assert(root.includes('id="doctorMessageForm"'),'Artist must be able to reply privately');
assert(!admin.includes('OFFICIAL ODIIN DELIVERY HEALTH REPORT'),'Mock reports removed from simplified admin');
assert(admin.includes('data-view="monitoring"'),'Admin must see confirmed monitoring');
assert(fs.readFileSync('assets/admin-operations.js','utf8').includes('Request artist correction'),'Release-specific correction requests remain actionable');
assert(adminJs.includes("data-decision=\"approved\""),'Worker requests must require admin approval');
assert(artistJs.includes("doctor_odiin_scan_release"),'Artist health checks must use the protected scanner');
assert(migration.includes("verified_external boolean not null default false"),'External confirmations must be evidenced');
assert(migration.includes("doctor-odiin-hourly-health"),'Hourly monitoring must be scheduled');
assert(migration.includes("status in ('pending','approved','denied','active','completed','failed')"),'Worker lifecycle must be controlled');
console.log('DOCTOR ODIIN regression checks passed');
