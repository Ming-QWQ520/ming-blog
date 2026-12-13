// Package repo 数据访问层。
//
// 依赖注入铁律：Service 层只依赖本包定义的接口（interface），
// 不感知 GORM / SQLite 细节 —— 实现类在构造时注入（见 cmd/server/main.go）。
package repo

import (
	"context"
	"time"

	"ming-blog/backend/internal/model"
)

// UserRepo 用户（管理员）表。
type UserRepo interface {
	Count(ctx context.Context) (int64, error)
	FindFirst(ctx context.Context) (*model.User, error)
	FindByUsername(ctx context.Context, username string) (*model.User, error)
	FindByID(ctx context.Context, id string) (*model.User, error)
	Create(ctx context.Context, u *model.User) error
	Update(ctx context.Context, u *model.User) error
	DeleteAll(ctx context.Context) error // 首登重置（FIRST_LOGIN=0）：清空管理员表
}

// ArticleQuery 文章列表查询条件（Service 层聚合后传入）。
type ArticleQuery struct {
	Page      int
	Size      int
	IDs       []string // 关键词命中正文的文章 ID 子集（空表示不限）
	Keyword   string   // 标题/摘要/标签 LIKE
	Category  string
	Tag       string
	Published *bool // nil 不限；false 仅草稿；true 仅已发布
}

// ArticleMetaRepo 文章元数据（索引）表。
type ArticleMetaRepo interface {
	List(ctx context.Context, q ArticleQuery) (list []model.ArticleMeta, total int64, err error)
	FindByID(ctx context.Context, id string) (*model.ArticleMeta, error)
	FindByIDOrSlug(ctx context.Context, key string) (*model.ArticleMeta, error)
	FindBySlug(ctx context.Context, slug string, excludeID string) (*model.ArticleMeta, error)
	Create(ctx context.Context, m *model.ArticleMeta) error
	Update(ctx context.Context, m *model.ArticleMeta) error
	UpsertPreserveLikes(ctx context.Context, m *model.ArticleMeta) error
	Delete(ctx context.Context, id string) error
	DeleteMissing(ctx context.Context, keepIDs []string) (int64, error)
	IncrementLikes(ctx context.Context, id string) (int64, error)
	RandomPublishedID(ctx context.Context) (string, error)
	CountPublished(ctx context.Context) (int64, error)
}

// CommentRepo 评论表。
type CommentRepo interface {
	ListByArticle(ctx context.Context, articleID string, limit int) ([]model.Comment, error)
	ListAll(ctx context.Context, limit int) ([]model.Comment, error)
	DistinctGithubLogins(ctx context.Context) ([]string, error)
	GuestNameEmails(ctx context.Context) ([]model.Comment, error)
	FindRecentByIdentity(ctx context.Context, articleID string, githubLogin, author, email string, since time.Time) (bool, error)
	Create(ctx context.Context, c *model.Comment) error
	Delete(ctx context.Context, id string) error
}

// SettingRepo 键值设置表。
type SettingRepo interface {
	GetMany(ctx context.Context, keys []string) (map[string]string, error)
	GetAll(ctx context.Context) (map[string]string, error)
	Upsert(ctx context.Context, key, value string) error
	Delete(ctx context.Context, key string) error
}

// MusicRepo 音乐配置（单例行）。
type MusicRepo interface {
	Get(ctx context.Context) (*model.MusicConfig, error)
	Save(ctx context.Context, m *model.MusicConfig) error
}
