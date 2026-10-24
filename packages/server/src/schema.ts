export const authSecuritySchema = `
CREATE INDEX IF NOT EXISTS auth_attempts_expiry ON auth_attempts(expires_at);
CREATE INDEX IF NOT EXISTS account_sessions_expiry ON account_sessions(expires_at);
`;
export const codeSchema = `
CREATE TABLE IF NOT EXISTS code_executions(job_id TEXT PRIMARY KEY,payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS code_contacts(bot_id TEXT NOT NULL,contact_key TEXT NOT NULL,payload TEXT NOT NULL,owner_job TEXT,PRIMARY KEY(bot_id,contact_key));
CREATE TABLE IF NOT EXISTS event_sessions(id TEXT PRIMARY KEY,bot_id TEXT NOT NULL,payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS code_collections(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,kind TEXT NOT NULL,name_key TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(project_id,kind,name_key));
CREATE TABLE IF NOT EXISTS code_memberships(collection_id TEXT NOT NULL,bot_id TEXT NOT NULL,contact_key TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(collection_id,bot_id,contact_key));
CREATE INDEX IF NOT EXISTS code_memberships_contact ON code_memberships(bot_id,contact_key,collection_id);
CREATE TABLE IF NOT EXISTS code_links(id TEXT PRIMARY KEY,bot_id TEXT NOT NULL,contact_key TEXT NOT NULL,expires_at INTEGER,one_shot INTEGER NOT NULL,used_at INTEGER,disabled INTEGER NOT NULL DEFAULT 0,payload TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS code_links_contact ON code_links(bot_id,contact_key);
CREATE TABLE IF NOT EXISTS code_pauses(bot_id TEXT NOT NULL,contact_key TEXT NOT NULL,until_at INTEGER NOT NULL,PRIMARY KEY(bot_id,contact_key));
CREATE TABLE IF NOT EXISTS telegram_message_history(bot_id TEXT NOT NULL,chat_key TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(bot_id,chat_key));
CREATE TABLE IF NOT EXISTS code_projects(project_id TEXT PRIMARY KEY,payload TEXT NOT NULL,owner_job TEXT);
CREATE TABLE IF NOT EXISTS code_artifacts(cache_key TEXT PRIMARY KEY,token_key TEXT UNIQUE NOT NULL,project_id TEXT NOT NULL,media_id TEXT NOT NULL,payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS telegram_invoices(id TEXT PRIMARY KEY,bot_id TEXT NOT NULL,payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS code_tag_migrations(bot_id TEXT NOT NULL,contact_key TEXT NOT NULL,PRIMARY KEY(bot_id,contact_key));
CREATE TABLE IF NOT EXISTS telegram_poll_context(bot_id TEXT NOT NULL,poll_key TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(bot_id,poll_key));
CREATE TABLE IF NOT EXISTS code_urgent_jobs(job_id TEXT PRIMARY KEY);
`;

export const broadcastSchema = `
CREATE TABLE IF NOT EXISTS broadcasts(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,state TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,scheduled_at INTEGER,payload TEXT NOT NULL,deleted_at INTEGER);
CREATE INDEX IF NOT EXISTS broadcasts_project_recent ON broadcasts(project_id,created_at,id);
CREATE INDEX IF NOT EXISTS broadcasts_project_state ON broadcasts(project_id,state,created_at,id);
`;

export const broadcastSourceStorageSchema = `
CREATE TABLE IF NOT EXISTS broadcast_sources(broadcast_id TEXT PRIMARY KEY,project_id TEXT NOT NULL,payload TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS broadcast_sources_project ON broadcast_sources(project_id);
`;

export const broadcastDeliverySchema = `
CREATE TABLE IF NOT EXISTS broadcast_runs(broadcast_id TEXT PRIMARY KEY,armed_at INTEGER NOT NULL,started_at INTEGER,finished_at INTEGER,fanout_done INTEGER NOT NULL DEFAULT 0,recipient_count INTEGER NOT NULL DEFAULT 0,sent_count INTEGER NOT NULL DEFAULT 0,failed_count INTEGER NOT NULL DEFAULT 0,skipped_count INTEGER NOT NULL DEFAULT 0,unknown_count INTEGER NOT NULL DEFAULT 0,error TEXT);
CREATE TABLE IF NOT EXISTS broadcast_sessions(id TEXT PRIMARY KEY,bot_id TEXT NOT NULL,payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS broadcast_deliveries(broadcast_id TEXT NOT NULL,session_id TEXT NOT NULL,job_id TEXT UNIQUE,bot_id TEXT NOT NULL,state TEXT NOT NULL,PRIMARY KEY(broadcast_id,session_id));
CREATE INDEX IF NOT EXISTS broadcast_deliveries_pending ON broadcast_deliveries(broadcast_id,state);
CREATE INDEX IF NOT EXISTS sessions_bot_cursor ON sessions(bot_id,id);
CREATE INDEX IF NOT EXISTS broadcasts_due ON broadcasts(state,scheduled_at);
`;

export const mediaSchema = `
CREATE TABLE IF NOT EXISTS media_assets(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,size INTEGER NOT NULL,state TEXT NOT NULL,created_at INTEGER NOT NULL,payload TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS media_assets_project ON media_assets(project_id,state);
CREATE INDEX IF NOT EXISTS media_assets_pending ON media_assets(state,created_at);
CREATE TABLE IF NOT EXISTS media_telegram_files(media_id TEXT NOT NULL,bot_id TEXT NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(media_id,bot_id,kind));
`;

export const sqliteSchema = `PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS bots(id TEXT PRIMARY KEY,name TEXT NOT NULL,username TEXT NOT NULL,token TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,active_flow TEXT,offset INTEGER NOT NULL DEFAULT 0,cooldown INTEGER NOT NULL DEFAULT 0,activated_at INTEGER NOT NULL DEFAULT 0,last_error TEXT);
      CREATE TABLE IF NOT EXISTS flows(id TEXT PRIMARY KEY,bot_id TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,bot_id TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,session_id TEXT NOT NULL,bot_id TEXT NOT NULL,flow_id TEXT NOT NULL,node_id TEXT NOT NULL,run_id TEXT NOT NULL,step INTEGER NOT NULL,due INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS jobs_due ON jobs(state,due);
      CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY,payload TEXT NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS updates(bot_id TEXT NOT NULL,update_id INTEGER NOT NULL,PRIMARY KEY(bot_id,update_id));
      CREATE TABLE IF NOT EXISTS limits(id TEXT PRIMARY KEY,next_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);

      CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,email_key TEXT UNIQUE NOT NULL,salt TEXT NOT NULL,password TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS account_sessions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS account_sessions_user ON account_sessions(user_id);
      CREATE TABLE IF NOT EXISTS auth_attempts(id TEXT PRIMARY KEY,attempts INTEGER NOT NULL,expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,title TEXT NOT NULL,owner_id TEXT NOT NULL,legacy_import INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS project_members(project_id TEXT NOT NULL,user_id TEXT NOT NULL,permissions TEXT NOT NULL,PRIMARY KEY(project_id,user_id));
      CREATE INDEX IF NOT EXISTS project_members_user ON project_members(user_id,project_id);
      CREATE TABLE IF NOT EXISTS editor_documents(project_id TEXT NOT NULL,id TEXT NOT NULL,title TEXT NOT NULL,payload TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0,checkpoint_revision INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(project_id,id));
      CREATE TABLE IF NOT EXISTS editor_leases(project_id TEXT NOT NULL,document_id TEXT NOT NULL,block_id TEXT NOT NULL,user_id TEXT NOT NULL,editor_id TEXT NOT NULL,token TEXT NOT NULL,generation TEXT NOT NULL,expires_at INTEGER NOT NULL,PRIMARY KEY(project_id,document_id,block_id));
      CREATE TABLE IF NOT EXISTS editor_events(project_id TEXT NOT NULL,document_id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(project_id,document_id,revision));
      CREATE TABLE IF NOT EXISTS editor_operations(project_id TEXT NOT NULL,document_id TEXT NOT NULL,id TEXT NOT NULL,actor_id TEXT NOT NULL,signature TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(project_id,document_id,id));
      CREATE TABLE IF NOT EXISTS editor_history(seq INTEGER PRIMARY KEY AUTOINCREMENT,project_id TEXT NOT NULL,document_id TEXT NOT NULL,user_id TEXT NOT NULL,group_id TEXT,updated_at INTEGER NOT NULL,state TEXT NOT NULL,payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS editor_history_user ON editor_history(project_id,document_id,user_id,seq);`;
