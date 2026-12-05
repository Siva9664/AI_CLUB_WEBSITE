import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {loadPostgresMigrations,verifyPostgresMigrationHistory} from '../server/migrations/pg-runner.js';

test('production readiness requires exact complete PostgreSQL migration history without writing',async()=>{
 const database=await PGlite.create();
 try{
  const migrations=loadPostgresMigrations();
  assert.deepEqual(migrations.map(m=>m.version),Array.from({length:20},(_,i)=>i+1));
  await database.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,checksum TEXT NOT NULL)');
  for(const m of migrations.slice(0,3))await database.query('INSERT INTO schema_migrations VALUES ($1,$2,$3)',[m.version,m.name,m.checksum]);
  await assert.rejects(()=>verifyPostgresMigrationHistory(database),/migration history differs/);
  for(const m of migrations.slice(3))await database.query('INSERT INTO schema_migrations VALUES ($1,$2,$3)',[m.version,m.name,m.checksum]);
  const before=(await database.query('SELECT * FROM schema_migrations ORDER BY version')).rows;
  assert.deepEqual(await verifyPostgresMigrationHistory(database),{version:20,count:20});
  assert.deepEqual((await database.query('SELECT * FROM schema_migrations ORDER BY version')).rows,before);
  await database.query("UPDATE schema_migrations SET checksum='invalid' WHERE version=20");
  await assert.rejects(()=>verifyPostgresMigrationHistory(database),/migration history differs/);
  await database.query('UPDATE schema_migrations SET checksum=$1 WHERE version=20',[migrations.at(-1).checksum]);
  await database.query("INSERT INTO schema_migrations VALUES(21,'future','future')");
  await assert.rejects(()=>verifyPostgresMigrationHistory(database),/migration history differs/);
 }finally{await database.close();}
});
