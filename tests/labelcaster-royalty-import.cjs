const {strict:assert}=require('node:assert');
const {stripTypeScriptTypes}=require('node:module');
const fs=require('node:fs'),path=require('node:path');

(async()=>{
  const helperPath='supabase/functions/_shared/labelcaster.ts';
  const source=stripTypeScriptTypes(fs.readFileSync(helperPath,'utf8'),{mode:'strip'});
  const helper=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  const header=helper.LABELCASTER_HEADERS.join(',');
  const row=['On The Spot Entertainment Group','2025-04-10','2025-01-01','2025-01-31','7333483087538','FLAWDA','OTS MULLAHZEE','QT3NM2400202','FLAWDA','OTS MULLAHZEE','Youtube','Art Track','track','US','2','0.100000000000000001','0.010000000000000001','0.09','0.045','YTEST1'];
  const parsed=helper.parseLabelcaster(header+'\n'+row.join(',')+'\n'+row.map((value,index)=>index===19?'YTEST2':value).join(','));
  assert.equal(parsed.rows.length,2);
  assert.equal(parsed.reportStart,'2025-01-01');
  assert.equal(parsed.reportEnd,'2025-01-31');
  assert.equal(parsed.totals.gross,'0.200000000000000002');
  assert.equal(parsed.totals.commission,'0.020000000000000002');
  assert.equal(parsed.totals.net,'0.18');
  assert.equal(parsed.totals.difference,'0');

  const uploaded='/workspace/scratch/529f54fc7f31/upload/ROYALTIES FROM 1.2025 TIL 9.2026(2).csv';
  if(fs.existsSync(uploaded)){
    const live=helper.parseLabelcaster(fs.readFileSync(uploaded,'utf8'));
    assert.equal(live.rows.length,3133,'uploaded Labelcaster statement row count changed');
    assert.equal(live.uniqueTransactions,3133,'source transaction IDs must be unique');
    assert.equal(live.reportStart,'2025-01-01');
    assert.equal(live.reportEnd,'2026-05-31');
    const difference=helper.decimalToScaled(live.totals.difference);assert.ok(difference<1000000000000n&&difference>-1000000000000n,'source total difference must remain below one trillionth of a dollar');
    assert.ok(live.rows.some(row=>row.values.track_title==='FLAWDA'&&row.values.ISRC==='QT3NM2400202'));
  }

  const migration=fs.readFileSync('supabase/migrations/20261122145000_labelcaster_csv_royalty_import.sql','utf8');
  const edge=fs.readFileSync('supabase/functions/labelcaster-royalty-import/index.ts','utf8');
  const admin=fs.readFileSync('admin/index.html','utf8');
  const artist=fs.readFileSync('index.html','utf8');
  assert.match(migration,/source_transaction_id text not null/);
  assert.match(migration,/security definer[\s\S]*private\.is_admin\(\)/);
  assert.match(migration,/payable_status[\s\S]*'held'/);
  assert.doesNotMatch(migration,/insert into public\.payouts/i,'approval must never issue a payout');
  assert.doesNotMatch(migration,/update public\.agreements/i,'royalty import must not alter agreements');
  assert.match(edge,/source_file_sha256/);
  assert.match(edge,/app_metadata\?\.role!=='admin'/);
  assert.match(edge,/match_status='correction'|match_status:\s*'correction'|match_status='duplicate'/);
  assert.match(admin,/data-view="royalties"/);
  assert.match(fs.readFileSync('assets/admin-operations.js','utf8'),/Import royalty statement/);
  assert.match(fs.readFileSync('assets/admin-operations.js','utf8'),/No payout/);
  assert.match(artist,/Reported earnings[\s\S]*Paid amounts[\s\S]*Outstanding obligations/);
  assert.ok(fs.existsSync(path.join('dist','assets','admin-labelcaster-import.js')));
  console.log('Labelcaster CSV parsing, precision, duplicate protection, review gate, ledger separation and no-payout controls passed.');
})().catch(error=>{console.error(error);process.exit(1)});

