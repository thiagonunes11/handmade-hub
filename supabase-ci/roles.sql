-- Roda uma vez, na criação do volume do banco. A senha vem do ambiente do contêiner (gerada por up.sh), nunca do Git.
\getenv pgpass POSTGRES_PASSWORD
ALTER USER authenticator WITH PASSWORD :'pgpass';
ALTER USER supabase_auth_admin WITH PASSWORD :'pgpass';
ALTER USER supabase_storage_admin WITH PASSWORD :'pgpass';
