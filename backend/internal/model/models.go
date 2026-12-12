// Package model 定义 GORM 数据模型。
//
// 存储铁律：文章正文只存在于本地 Markdown 文件（data/posts/<id>.md，含 Frontmatter），
// SQLite 仅保存文章索引 / 元数据；点赞数、评论等动态数据归数据库。
package model

import "time"

// User 管理员账号（单用户个人博客）。
type User struct {
	ID           string    `gorm:"primaryKey;size:32" json:"id"`
	Username     string    `gorm:"uniqueIndex;size:64" json:"username"`
	PasswordHash string    `gorm:"size:256" json:"-"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// ArticleMeta 文章元数据（索引）：SQLite 里只有这张表，正文在 Markdown 文件。
type ArticleMeta struct {
	ID        string    `gorm:"primaryKey;size:32" json:"id"`
	Slug      *string   `gorm:"uniqueIndex;size:64" json:"slug"` // 自定义链接名；nil 时用 id
	Title     string    `gorm:"size:200" json:"title"`
	PageTitle string    `gorm:"size:120" json:"pageTitle"`
	Summary   string    `gorm:"size:500" json:"summary"`
	Category  string    `gorm:"size:60" json:"category"`
	Tags      string    `gorm:"size:200" json:"tags"` // 逗号分隔
	Published bool      `json:"published"`
	Likes     int       `json:"likes"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// TableName 显式命名（默认复数命名策略亦可，显式更清晰）。
func (ArticleMeta) TableName() string { return "article_metas" }

// Comment 评论：游客留言或 GitHub OAuth 登录身份。
type Comment struct {
	ID          string    `gorm:"primaryKey;size:32" json:"id"`
	ArticleID   string    `gorm:"index:idx_comment_article;size:32" json:"articleId"`
	Author      string    `gorm:"size:60" json:"author"`
	Email       string    `gorm:"size:100" json:"-"` // 隐私：公开接口一律不带邮箱
	Website     string    `gorm:"size:200" json:"website"`
	Avatar      string    `gorm:"size:500" json:"avatar"`
	GithubLogin string    `gorm:"size:60" json:"githubLogin"`
	Content     string    `gorm:"size:1000" json:"content"`
	CreatedAt   time.Time `json:"createdAt"`

	Article ArticleMeta `gorm:"foreignKey:ArticleID;constraint:OnDelete:CASCADE" json:"-"`
}

// Setting 键值设置（站点展示配置 / GitHub OAuth / 后台端点等）。
type Setting struct {
	Key       string    `gorm:"primaryKey;size:64" json:"key"`
	Value     string    `gorm:"size:60000" json:"value"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// MusicConfig 音乐配置单例（ID 恒为 1）：网易云 Cookie / 歌单 ID / 歌单曲目 JSON。
// 硬性约束：Go 不实现音乐流代理 —— 曲目播放由前端直接请求第三方 API，此处仅存基础数据。
type MusicConfig struct {
	ID         int       `gorm:"primaryKey" json:"id"`
	Cookie     string    `gorm:"size:4000" json:"-"` // 网易云 Cookie（含 MUSIC_U 登录凭证）
	PlaylistID string    `gorm:"size:40" json:"playlistId"`
	Tracks     string    `gorm:"size:20000" json:"-"` // 曲目 JSON：[{ id, name, artist, cover }]
	UpdatedAt  time.Time `json:"updatedAt"`
}

// TableName 显式命名。
func (MusicConfig) TableName() string { return "music_config" }

// AllModels 供 AutoMigrate 使用。
func AllModels() []any {
	return []any{&User{}, &ArticleMeta{}, &Comment{}, &Setting{}, &MusicConfig{}}
}
