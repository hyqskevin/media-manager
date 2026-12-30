-- Initial schema from docs/database-schema.md. Apply only to a new database.
BEGIN;
CREATE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;
-- 平台表
CREATE TABLE platforms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(50) NOT NULL,  -- weibo / zhihu / xiaohongshu / ...
    display_name VARCHAR(100) NOT NULL,
    icon VARCHAR(50),
    homepage VARCHAR(500),
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 索引
CREATE UNIQUE INDEX uq_platforms_name ON platforms (name);

-- 媒体账号表（team_id / created_by 为逻辑外键；platform_id 为同库真实外键）
CREATE TABLE media_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    team_id UUID NOT NULL,
    platform_id UUID NOT NULL,
    account_name VARCHAR(200) NOT NULL,
    account_id VARCHAR(200),  -- 平台原生账号 ID
    account_avatar VARCHAR(500),
    status VARCHAR(20) DEFAULT 'active',  -- active / expired / banned / relogin_required
    cookies JSONB,  -- 加密存储
    cookie_expires_at TIMESTAMPTZ,
    last_login_at TIMESTAMPTZ,
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT fk_media_accounts_platform FOREIGN KEY (platform_id) REFERENCES platforms(id)
);

-- 索引
CREATE INDEX idx_media_accounts_team_id ON media_accounts (team_id);
CREATE INDEX idx_media_accounts_platform_id ON media_accounts (platform_id);
CREATE INDEX idx_media_accounts_status ON media_accounts (status);

-- 触发器
CREATE TRIGGER trg_media_accounts_updated_at
    BEFORE UPDATE ON media_accounts
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

-- 工作流任务表（草稿 / 海报为跨库逻辑外键）
CREATE TABLE workflow_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    team_id UUID NOT NULL,
    title VARCHAR(500) NOT NULL,
    description TEXT,
    stage VARCHAR(20) DEFAULT 'drafting',  -- drafting / reviewing / scheduling / publishing / published / failed
    position INTEGER DEFAULT 0,  -- 看板列内排序
    assignee_id UUID,
    draft_id UUID,   -- 逻辑外键→edit.drafts.id
    poster_id UUID,  -- 逻辑外键→generate.posters.id
    scheduled_at TIMESTAMPTZ,
    published_at TIMESTAMPTZ,
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 索引
CREATE INDEX idx_workflow_tasks_team_id ON workflow_tasks (team_id);
CREATE INDEX idx_workflow_tasks_stage ON workflow_tasks (stage);
CREATE INDEX idx_workflow_tasks_assignee_id ON workflow_tasks (assignee_id);
CREATE INDEX idx_workflow_tasks_position ON workflow_tasks (position);

-- 触发器
CREATE TRIGGER trg_workflow_tasks_updated_at
    BEFORE UPDATE ON workflow_tasks
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

-- 发布任务表（workflow_task_id / media_account_id 为同库逻辑外键）
CREATE TABLE publish_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workflow_task_id UUID,
    media_account_id UUID,
    platform VARCHAR(50) NOT NULL,
    content TEXT NOT NULL,
    images JSONB DEFAULT '[]',
    status VARCHAR(20) DEFAULT 'pending',  -- pending / publishing / success / failed / retrying
    error_message TEXT,
    retry_count INTEGER DEFAULT 0,
    max_retries INTEGER DEFAULT 3,
    next_retry_at TIMESTAMPTZ,
    published_at TIMESTAMPTZ,
    platform_post_id VARCHAR(500),   -- 平台返回的帖子 ID
    platform_post_url VARCHAR(1000),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 索引
CREATE INDEX idx_publish_tasks_workflow_id ON publish_tasks (workflow_task_id);
CREATE INDEX idx_publish_tasks_account_id ON publish_tasks (media_account_id);
CREATE INDEX idx_publish_tasks_status ON publish_tasks (status);
CREATE INDEX idx_publish_tasks_next_retry ON publish_tasks (next_retry_at);

-- 触发器
CREATE TRIGGER trg_publish_tasks_updated_at
    BEFORE UPDATE ON publish_tasks
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

-- 素材库表
CREATE TABLE materials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    team_id UUID NOT NULL,
    title VARCHAR(500) NOT NULL,
    material_type VARCHAR(20),  -- text / image / video / link
    content TEXT,
    file_url VARCHAR(1000),
    source VARCHAR(20),  -- browse / edit / manual
    source_url VARCHAR(1000),
    tags JSONB DEFAULT '[]',
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 索引
CREATE INDEX idx_materials_team_id ON materials (team_id);
CREATE INDEX idx_materials_type ON materials (material_type);
CREATE INDEX idx_materials_created_at ON materials (created_at);

-- 内容日历表
CREATE TABLE content_schedule (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    team_id UUID NOT NULL,
    workflow_task_id UUID,
    platform VARCHAR(50) NOT NULL,
    scheduled_date DATE NOT NULL,
    scheduled_time TIME NOT NULL,
    status VARCHAR(20) DEFAULT 'planned',  -- planned / published / cancelled
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 索引
CREATE INDEX idx_content_schedule_team_date ON content_schedule (team_id, scheduled_date);
CREATE INDEX idx_content_schedule_workflow_id ON content_schedule (workflow_task_id);

-- 收藏夹表
CREATE TABLE collections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    team_id UUID NOT NULL,
    name VARCHAR(200) NOT NULL,
    description TEXT,
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 索引
CREATE INDEX idx_collections_team_id ON collections (team_id);

-- 触发器
CREATE TRIGGER trg_collections_updated_at
    BEFORE UPDATE ON collections
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();

-- 收藏条目表（item_id 为多态逻辑外键；collection_id 为同库真实外键）
CREATE TABLE collection_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    collection_id UUID NOT NULL,
    item_type VARCHAR(20) NOT NULL,  -- info / draft / poster / material
    item_id UUID NOT NULL,
    title VARCHAR(500),
    thumbnail_url VARCHAR(500),
    source_url VARCHAR(1000),
    added_by UUID NOT NULL,
    added_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT fk_collection_items_collection FOREIGN KEY (collection_id) REFERENCES collections(id)
);

-- 索引
CREATE UNIQUE INDEX uq_collection_items_collection_type_item ON collection_items (collection_id, item_type, item_id);
CREATE INDEX idx_collection_items_collection_id ON collection_items (collection_id);

-- 工作流规则表
CREATE TABLE workflow_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    team_id UUID NOT NULL,
    name VARCHAR(200) NOT NULL,
    trigger_stage VARCHAR(20) NOT NULL,
    target_stage VARCHAR(20) NOT NULL,
    conditions JSONB DEFAULT '{}',
    is_enabled BOOLEAN DEFAULT TRUE,
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 索引
CREATE INDEX idx_workflow_rules_team_id ON workflow_rules (team_id);
CREATE INDEX idx_workflow_rules_is_enabled ON workflow_rules (is_enabled);

-- 工作流规则触发日志表
CREATE TABLE workflow_rule_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_id UUID,
    workflow_task_id UUID,
    triggered_at TIMESTAMPTZ DEFAULT NOW(),
    details JSONB DEFAULT '{}'
);

-- 索引
CREATE INDEX idx_workflow_rule_logs_rule_id ON workflow_rule_logs (rule_id);
CREATE INDEX idx_workflow_rule_logs_task_id ON workflow_rule_logs (workflow_task_id);

-- 账号每日统计表（media_account_id 为同库逻辑外键）
CREATE TABLE account_daily_stats (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    media_account_id UUID NOT NULL,
    stat_date DATE NOT NULL,
    followers_count INTEGER,
    following_count INTEGER,
    posts_count INTEGER,
    likes_count INTEGER,
    extra_data JSONB DEFAULT '{}'
);

-- 索引
CREATE UNIQUE INDEX uq_account_stats_account_date ON account_daily_stats (media_account_id, stat_date);

-- 文章指标表（publish_task_id 为同库逻辑外键）
CREATE TABLE article_metrics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    publish_task_id UUID NOT NULL,
    platform_post_id VARCHAR(500),
    views INTEGER,
    likes INTEGER,
    comments INTEGER,
    shares INTEGER,
    collected_at TIMESTAMPTZ DEFAULT NOW()
);

-- 索引
CREATE INDEX idx_article_metrics_publish_task_id ON article_metrics (publish_task_id);
CREATE INDEX idx_article_metrics_collected_at ON article_metrics (collected_at);

COMMIT;
