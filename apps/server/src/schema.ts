// Migrations run inside one transaction, before any request can access the database.
export const migrations = [
  `
CREATE TABLE books (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, synopsis TEXT NOT NULL, user_premise TEXT NOT NULL,
 genre TEXT NOT NULL,pov_mode TEXT NOT NULL,tone_tags_json TEXT NOT NULL,style_guide TEXT NOT NULL,
 style_samples_json TEXT NOT NULL,banned_phrases_json TEXT NOT NULL,master_outline TEXT NOT NULL,
 target_chapter_words INTEGER NOT NULL,auto_prefetch_enabled INTEGER NOT NULL DEFAULT 0,
 spoiler_shield_enabled INTEGER NOT NULL DEFAULT 1,
 active_branch_id TEXT REFERENCES branches(id) DEFERRABLE INITIALLY DEFERRED,
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL
);
CREATE TABLE branches (
 id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,
 name TEXT NOT NULL,parent_id TEXT REFERENCES branches, fork_index INTEGER NOT NULL DEFAULT 0,
 head_chapter_id TEXT REFERENCES chapters DEFERRABLE INITIALLY DEFERRED,
 master_outline TEXT NOT NULL,seed_json TEXT NOT NULL DEFAULT '{}',progress_index INTEGER NOT NULL DEFAULT 0,
 progress_pct REAL NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(book_id,name)
);
CREATE TABLE volumes (
 id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,branch_id TEXT NOT NULL REFERENCES branches ON DELETE CASCADE,
 volume_index INTEGER NOT NULL,title TEXT NOT NULL,outline TEXT NOT NULL,digest_summary TEXT NOT NULL DEFAULT '',
 start_chapter INTEGER NOT NULL,end_chapter INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('planning','ongoing','completed')),created_at TEXT NOT NULL,updated_at TEXT NOT NULL, UNIQUE(branch_id,volume_index)
);
CREATE TABLE chapters (
 id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,branch_id TEXT NOT NULL REFERENCES branches ON DELETE CASCADE,
 volume_id TEXT NOT NULL REFERENCES volumes, parent_chapter_id TEXT REFERENCES chapters,
 chapter_index INTEGER NOT NULL,title TEXT NOT NULL,beat_sheet_json TEXT NOT NULL,content TEXT NOT NULL DEFAULT '',
 summary TEXT NOT NULL DEFAULT '',timeline_marker TEXT NOT NULL DEFAULT '',word_count INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL CHECK(status IN ('planned','generating','paused','archiving','completed','failed','archive_failed')),
 prompt_snapshot_json TEXT NOT NULL DEFAULT '{}', token_usage_json TEXT NOT NULL DEFAULT '{}',
 warnings_json TEXT NOT NULL DEFAULT '[]',events_json TEXT NOT NULL DEFAULT '[]',error TEXT NOT NULL DEFAULT '',
 world_json TEXT NOT NULL DEFAULT '',before_json TEXT NOT NULL DEFAULT '', request_json TEXT NOT NULL DEFAULT '{}',
 revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(branch_id,chapter_index)
);
CREATE INDEX chapters_by_book ON chapters(book_id);
CREATE INDEX chapter_parent ON chapters(parent_chapter_id);
CREATE TABLE reading_progress (
 branch_id TEXT NOT NULL REFERENCES branches ON DELETE CASCADE, chapter_id TEXT NOT NULL REFERENCES chapters ON DELETE CASCADE,
 pct REAL NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(branch_id,chapter_id)
);
CREATE TABLE chapter_revisions (
 id TEXT PRIMARY KEY,chapter_id TEXT NOT NULL REFERENCES chapters ON DELETE CASCADE,version_number INTEGER NOT NULL,
 content TEXT NOT NULL,reason TEXT NOT NULL,snapshot_json TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(chapter_id,version_number)
);
CREATE TABLE interventions (
 id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,branch_id TEXT NOT NULL REFERENCES branches ON DELETE CASCADE,
 chapter_id TEXT REFERENCES chapters ON DELETE CASCADE,scope TEXT NOT NULL CHECK(scope IN ('next_chapter','paragraph_fork','global_arc')),
 instruction TEXT NOT NULL,selected_excerpt TEXT,status TEXT NOT NULL CHECK(status IN ('pending','applied','archived')),created_at TEXT NOT NULL
);
CREATE INDEX interventions_by_line ON interventions(branch_id,scope,status);
CREATE TABLE lore_entries (
 id TEXT NOT NULL,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,branch_id TEXT NOT NULL REFERENCES branches ON DELETE CASCADE,
 category TEXT NOT NULL CHECK(category IN ('character','location','faction','item','rule','foreshadowing')),
 name TEXT NOT NULL,aliases_json TEXT NOT NULL,keywords_json TEXT NOT NULL,static_profile TEXT NOT NULL,dynamic_state TEXT NOT NULL,
 knowledge_json TEXT NOT NULL DEFAULT '[]',status TEXT NOT NULL CHECK(status IN ('active','resolved','archived')),
 always_include INTEGER NOT NULL,user_locked INTEGER NOT NULL,first_seen_chapter_id TEXT REFERENCES chapters,
 last_updated_chapter_id TEXT REFERENCES chapters,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
 PRIMARY KEY(branch_id,id),UNIQUE(branch_id,category,name)
);
CREATE TABLE memory_audit_logs (
 id TEXT PRIMARY KEY,batch_id TEXT NOT NULL,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,branch_id TEXT NOT NULL REFERENCES branches ON DELETE CASCADE,
 chapter_id TEXT NOT NULL REFERENCES chapters ON DELETE CASCADE,target_type TEXT NOT NULL,target_id TEXT NOT NULL,action TEXT NOT NULL,
 before_json TEXT, after_json TEXT, rolled_back INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL
);
CREATE INDEX audits_by_line ON memory_audit_logs(branch_id,created_at);
CREATE INDEX audits_by_batch ON memory_audit_logs(batch_id);
CREATE TABLE branch_options (
 id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,
 source_chapter_id TEXT NOT NULL REFERENCES chapters ON DELETE CASCADE,branch_id TEXT NOT NULL REFERENCES branches ON DELETE CASCADE,
 title TEXT NOT NULL,teaser TEXT NOT NULL,style_tag TEXT NOT NULL,planner_hint TEXT NOT NULL, selected INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL
);
CREATE INDEX options_by_parent ON branch_options(branch_id,source_chapter_id);
CREATE TABLE digests (
 id TEXT PRIMARY KEY,branch_id TEXT NOT NULL REFERENCES branches ON DELETE CASCADE,
 start_chapter INTEGER NOT NULL,end_chapter INTEGER NOT NULL,summary TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(branch_id,start_chapter)
);
CREATE TABLE tasks (
 id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,branch_id TEXT NOT NULL REFERENCES branches ON DELETE CASCADE,
 chapter_id TEXT NOT NULL REFERENCES chapters ON DELETE CASCADE,kind TEXT NOT NULL,stage TEXT NOT NULL,status TEXT NOT NULL,
 error TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX one_task_per_book ON tasks(book_id) WHERE status='running';
CREATE TABLE llm_profiles (
 id TEXT PRIMARY KEY,name TEXT NOT NULL,base_url TEXT NOT NULL,api_key TEXT NOT NULL,model_name TEXT NOT NULL,roles_json TEXT NOT NULL,
 temperature REAL NOT NULL,top_p REAL NOT NULL,max_tokens INTEGER NOT NULL,context_limit INTEGER NOT NULL,json_mode INTEGER NOT NULL,
 created_at TEXT NOT NULL,updated_at TEXT NOT NULL
);
CREATE TABLE role_bindings(role TEXT PRIMARY KEY,profile_id TEXT NOT NULL);
CREATE TABLE prompt_templates (
 template_key TEXT PRIMARY KEY,name TEXT NOT NULL,content TEXT NOT NULL,is_custom INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL
);
CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
`,
  `
CREATE TABLE history_objects (
 book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
 ref INTEGER NOT NULL,kind TEXT NOT NULL,value_json TEXT NOT NULL,
 PRIMARY KEY(book_id,ref), UNIQUE(book_id,kind,value_json)
);
CREATE INDEX chapter_volume ON chapters(volume_id);
CREATE INDEX task_book ON tasks(book_id);
CREATE INDEX lore_by_book ON lore_entries(book_id);
CREATE INDEX audit_by_book ON memory_audit_logs(book_id);
`,
  `
-- Keep title/index lookups off the large chapter rows with prompts and snapshots.
CREATE INDEX chapters_catalog ON chapters(id,parent_chapter_id,chapter_index,word_count,branch_id,volume_id,status,updated_at,title);
CREATE INDEX chapters_in_progress ON chapters(branch_id,chapter_index) WHERE status <> 'completed';
CREATE INDEX recent_bookmarks ON reading_progress(branch_id,updated_at DESC,chapter_id);
CREATE INDEX lore_in_creation_order ON lore_entries(branch_id);
CREATE INDEX options_by_book ON branch_options(book_id);
CREATE INDEX interventions_by_book ON interventions(book_id);
CREATE INDEX volumes_by_book ON volumes(book_id);
`,
  `
-- Derived, rebuildable snapshot indexes. This table is deliberately excluded
-- from portable backups. Updates and deletes invalidate the row transactionally.
CREATE TABLE current_lore_refs (
 branch_id TEXT NOT NULL, lore_id TEXT NOT NULL, ref INTEGER NOT NULL,
 PRIMARY KEY(branch_id,lore_id),
 FOREIGN KEY(branch_id,lore_id) REFERENCES lore_entries(branch_id,id) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE TRIGGER invalidate_lore_snapshot AFTER UPDATE ON lore_entries BEGIN
  DELETE FROM current_lore_refs WHERE branch_id=OLD.branch_id AND lore_id=OLD.id;
END;
CREATE INDEX lore_with_aliases ON lore_entries(branch_id,category) WHERE aliases_json!='[]';
CREATE INDEX audits_by_order ON memory_audit_logs(branch_id);
`,
  `
-- Private reading notes stay out of the story, its prompt and its history.
CREATE TABLE clippings (
 id TEXT PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,
 branch_id TEXT NOT NULL REFERENCES branches ON DELETE CASCADE,
 chapter_id TEXT NOT NULL REFERENCES chapters ON DELETE CASCADE,
 revision INTEGER NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL,
 excerpt TEXT NOT NULL, created_at TEXT NOT NULL,
 UNIQUE(branch_id,chapter_id,revision,start,end)
);
CREATE INDEX clippings_by_line ON clippings(branch_id,created_at DESC,id DESC);
CREATE INDEX clippings_by_book ON clippings(book_id);
CREATE INDEX clippings_by_chapter ON clippings(chapter_id);
`,
  `
ALTER TABLE llm_profiles ADD COLUMN reasoning_effort TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE llm_profiles ADD COLUMN reasoning_protocol TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE llm_profiles ADD COLUMN web_search TEXT NOT NULL DEFAULT 'off';
ALTER TABLE llm_profiles ADD COLUMN tavily_key TEXT NOT NULL DEFAULT '';
`,
  `
CREATE TABLE search_credentials (
  profile_id TEXT NOT NULL REFERENCES llm_profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  PRIMARY KEY (profile_id, provider)
) WITHOUT ROWID;
INSERT INTO search_credentials(profile_id,provider,ciphertext)
  SELECT id,'tavily',tavily_key FROM llm_profiles WHERE tavily_key != '';
UPDATE llm_profiles SET tavily_key='' WHERE tavily_key != '';
`,
  `
CREATE TABLE book_covers (
 book_id TEXT PRIMARY KEY NOT NULL REFERENCES books(id) ON DELETE CASCADE,
 art TEXT NOT NULL, stamp TEXT NOT NULL
);
`,
  `
CREATE TABLE cover_originals (
 id TEXT PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
 created TEXT NOT NULL, mime TEXT NOT NULL, thumb TEXT, image BLOB NOT NULL
);
CREATE INDEX cover_album ON cover_originals(book_id);
`,
]
