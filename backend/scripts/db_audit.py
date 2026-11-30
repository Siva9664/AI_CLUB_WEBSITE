import sys
import pathlib
import json
import hashlib
import os
import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import inspect, text
from sqlalchemy.exc import SQLAlchemyError

# Ensure project root is on sys.path for imports
project_root = pathlib.Path(__file__).resolve().parents[2]
if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

# Import async engine defined in app.core.database
from app.core.database import engine as async_engine

async def run_audit():
    # Build async engine targeting production DB (read‑only)
    target_url = async_engine.url.set(database='ai_club_db')
    engine = create_async_engine(target_url, future=True)
    report = {}
    async with engine.begin() as conn:
        # enforce read‑only transaction
        await conn.execute(text('SET TRANSACTION READ ONLY'))
        # verify read‑only flag
        ro_flag = await conn.execute(text('SHOW transaction_read_only'))
        ro_flag_val = ro_flag.scalar()
        assert ro_flag_val.lower() == 'on', f"transaction_read_only is {ro_flag_val}, expected 'on'"
        report['transaction_read_only'] = ro_flag_val
        # verify connection identity
        db_info = await conn.execute(text('SELECT current_database(), current_user, inet_server_port()'))
        db_name, db_user, db_port = db_info.one()
        assert db_name == 'ai_club_db', f"connected to {db_name}, expected ai_club_db"
        assert db_user == 'ai_club_user', f"connected as {db_user}, expected ai_club_user"
        assert str(db_port) == '5433', f"connected on port {db_port}, expected 5433"
        report['db_identity'] = {'database': db_name, 'user': db_user, 'port': db_port}
        # schema inspection via run_sync
        def inspect_sync(sync_conn):
            inspector = inspect(sync_conn)
            tables = inspector.get_table_names()
            schema_info = {}
            for tbl in tables:
                cols = inspector.get_columns(tbl)
                pk = inspector.get_pk_constraint(tbl)
                fks = inspector.get_foreign_keys(tbl)
                indexes = inspector.get_indexes(tbl)
                uniques = inspector.get_unique_constraints(tbl)
                # verify table exists before counting rows
                rowcnt = sync_conn.execute(text(f'SELECT COUNT(*) FROM "{tbl}"')).scalar()
                schema_info[tbl] = {
                    'columns': cols,
                    'primary_key': pk,
                    'foreign_keys': fks,
                    'indexes': indexes,
                    'unique_constraints': uniques,
                    'row_count': rowcnt,
                }
            return schema_info
        schema_info = await conn.run_sync(inspect_sync)
        report['tables'] = schema_info
        # migration history
        migs = []
        mig_rows = await conn.execute(text('SELECT version, checksum FROM schema_migrations ORDER BY version'))
        for row in mig_rows:
            migs.append({'version': row.version, 'checksum': row.checksum})
        report['migrations_db'] = migs
        # legacy file checksums
        mig_dir = pathlib.Path('/home/shiva/Projects/AI_CLUB_WEBSITE/server/migrations/pg')
        file_checksums = {}
        for p in sorted(mig_dir.glob('*.sql')):
            data = p.read_bytes()
            file_checksums[p.name] = hashlib.sha256(data).hexdigest()
        report['migrations_files'] = file_checksums
        # compare migrations
        db_versions = {m['version'] for m in migs}
        file_versions = {p.name.split('_')[0] for p in mig_dir.glob('*.sql')}
        missing_in_db = file_versions - db_versions
        missing_in_files = db_versions - file_versions
        report['migration_discrepancies'] = {
            'missing_in_db': list(missing_in_db),
            'missing_in_files': list(missing_in_files),
        }
        # roll‑number integrity checks
        roll_info = {}
        sp_res = await conn.execute(text('SELECT COUNT(*) as total, COUNT(DISTINCT academic_roll_number) as distinct FROM student_profiles'))
        total_sp, distinct_sp = sp_res.one()
        roll_info['student_profiles'] = {'total': total_sp, 'distinct': distinct_sp}
        u_res = await conn.execute(text('SELECT COUNT(*) as total, COUNT(DISTINCT roll_number) as distinct FROM users'))
        total_u, distinct_u = u_res.one()
        roll_info['users'] = {'total': total_u, 'distinct': distinct_u}
        email_like = (await conn.execute(text("SELECT COUNT(*) FROM users WHERE roll_number LIKE '%@%'"))).scalar()
        roll_info['users_email_like'] = email_like
        report['roll_number'] = roll_info
    await engine.dispose()
    return report

def main():
    try:
        report = asyncio.run(run_audit())
        # write report to scratch directory with restrictive perms
        # Determine absolute scratch directory relative to this script
        scratch_dir = pathlib.Path(__file__).resolve().parents[1] / "scratch"
        scratch_dir.mkdir(parents=True, exist_ok=True)
        os.chmod(scratch_dir, 0o700)
        out_path = scratch_dir / 'db_audit_report.json'
        out_path.write_text(json.dumps(report, indent=2, default=str))
        os.chmod(out_path, 0o600)
        print('AUDIT_SUCCESS')
        sys.exit(0)
    except AssertionError as ae:
        print('AUDIT_FAILURE AssertionError', str(ae), file=sys.stderr)
        sys.exit(2)
    except SQLAlchemyError as e:
        print('AUDIT_FAILURE SQLAlchemyError', e.__class__.__name__, str(e), file=sys.stderr)
        sys.exit(3)
    except Exception as e:
        print('AUDIT_FAILURE', e.__class__.__name__, str(e), file=sys.stderr)
        sys.exit(4)

if __name__ == '__main__':
    main()
