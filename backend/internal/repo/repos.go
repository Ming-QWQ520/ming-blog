package repo

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"

	"ming-blog/backend/internal/model"
)

// ErrNotFound 记录不存在（仓储层统一哨兵错误，Service 层据此映射业务错误）。
var ErrNotFound = errors.New("record not found")

// translate 把 gorm 的记录不存在错误归一化为 ErrNotFound。
func translate(err error) error {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrNotFound
	}
	return err
}

// ========== UserRepo ==========

type userRepo struct{ db *gorm.DB }

// NewUserRepo 构造 GORM 版 UserRepo。
func NewUserRepo(db *gorm.DB) UserRepo { return &userRepo{db: db} }

func (r *userRepo) Count(ctx context.Context) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&model.User{}).Count(&n).Error
	return n, err
}

func (r *userRepo) FindFirst(ctx context.Context) (*model.User, error) {
	var u model.User
	if err := r.db.WithContext(ctx).First(&u).Error; err != nil {
		return nil, translate(err)
	}
	return &u, nil
}

func (r *userRepo) FindByUsername(ctx context.Context, username string) (*model.User, error) {
	var u model.User
	if err := r.db.WithContext(ctx).Where("username = ?", username).First(&u).Error; err != nil {
		return nil, translate(err)
	}
	return &u, nil
}

func (r *userRepo) FindByID(ctx context.Context, id string) (*model.User, error) {
	var u model.User
	if err := r.db.WithContext(ctx).First(&u, "id = ?", id).Error; err != nil {
		return nil, translate(err)
	}
	return &u, nil
}

func (r *userRepo) Create(ctx context.Context, u *model.User) error {
	return r.db.WithContext(ctx).Create(u).Error
}

func (r *userRepo) Update(ctx context.Context, u *model.User) error {
	return r.db.WithContext(ctx).Save(u).Error
}

func (r *userRepo) DeleteAll(ctx context.Context) error {
	return r.db.WithContext(ctx).Exec("DELETE FROM users").Error
}

// ========== ArticleMetaRepo ==========

type articleRepo struct{ db *gorm.DB }

// NewArticleRepo 构造 GORM 版 ArticleMetaRepo。
func NewArticleRepo(db *gorm.DB) ArticleMetaRepo { return &articleRepo{db: db} }

func (r *articleRepo) List(ctx context.Context, q ArticleQuery) ([]model.ArticleMeta, int64, error) {
	db := r.db.WithContext(ctx).Model(&model.ArticleMeta{})
	if q.Published != nil {
		db = db.Where("published = ?", *q.Published)
	}
	if q.Category != "" {
		db = db.Where("category = ?", q.Category)
	}
	if q.Tag != "" {
		db = db.Where("tags LIKE ?", "%"+q.Tag+"%")
	}
	if q.Keyword != "" {
		kw := "%" + q.Keyword + "%"
		if len(q.IDs) > 0 {
			// 关键词同时命中正文（Markdown 文件扫描）时，命中集合一并纳入
			db = db.Where("(title LIKE ? OR summary LIKE ? OR tags LIKE ? OR id IN ?)", kw, kw, kw, q.IDs)
		} else {
			db = db.Where("(title LIKE ? OR summary LIKE ? OR tags LIKE ?)", kw, kw, kw)
		}
	} else if len(q.IDs) > 0 {
		db = db.Where("id IN ?", q.IDs)
	}

	var total int64
	if err := db.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	page, size := q.Page, q.Size
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 100 {
		size = 20
	}
	var list []model.ArticleMeta
	err := db.
		Order("created_at DESC").
		Offset((page - 1) * size).
		Limit(size).
		Find(&list).Error
	return list, total, err
}

func (r *articleRepo) FindByID(ctx context.Context, id string) (*model.ArticleMeta, error) {
	var m model.ArticleMeta
	if err := r.db.WithContext(ctx).First(&m, "id = ?", id).Error; err != nil {
		return nil, translate(err)
	}
	return &m, nil
}

func (r *articleRepo) FindByIDOrSlug(ctx context.Context, key string) (*model.ArticleMeta, error) {
	var m model.ArticleMeta
	err := r.db.WithContext(ctx).Where("id = ? OR slug = ?", key, key).First(&m).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

func (r *articleRepo) FindBySlug(ctx context.Context, slug string, excludeID string) (*model.ArticleMeta, error) {
	var m model.ArticleMeta
	db := r.db.WithContext(ctx).Where("slug = ?", slug)
	if excludeID != "" {
		db = db.Where("id <> ?", excludeID)
	}
	err := db.First(&m).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

func (r *articleRepo) Create(ctx context.Context, m *model.ArticleMeta) error {
	return r.db.WithContext(ctx).Create(m).Error
}

func (r *articleRepo) Update(ctx context.Context, m *model.ArticleMeta) error {
	return r.db.WithContext(ctx).Save(m).Error
}

// UpsertPreserveLikes 按 ID 同步元数据（Markdown → SQLite 方向）：已存在时保留点赞数。
func (r *articleRepo) UpsertPreserveLikes(ctx context.Context, m *model.ArticleMeta) error {
	var existing model.ArticleMeta
	err := r.db.WithContext(ctx).First(&existing, "id = ?", m.ID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return r.db.WithContext(ctx).Create(m).Error
	}
	if err != nil {
		return err
	}
	m.Likes = existing.Likes
	m.CreatedAt = existing.CreatedAt
	return r.db.WithContext(ctx).Save(m).Error
}

func (r *articleRepo) Delete(ctx context.Context, id string) error {
	// 评论以 ON DELETE CASCADE 级联删除
	return r.db.WithContext(ctx).Delete(&model.ArticleMeta{}, "id = ?", id).Error
}

// DeleteMissing 删除不在 keepIDs 中的元数据行（文件被手工删除后的同步清理）。
func (r *articleRepo) DeleteMissing(ctx context.Context, keepIDs []string) (int64, error) {
	db := r.db.WithContext(ctx)
	if len(keepIDs) == 0 {
		var n int64
		if err := db.Model(&model.ArticleMeta{}).Count(&n).Error; err != nil {
			return 0, err
		}
		if n == 0 {
			return 0, nil
		}
		res := db.Where("1 = 1").Delete(&model.ArticleMeta{})
		return res.RowsAffected, res.Error
	}
	res := db.Not(keepIDs).Delete(&model.ArticleMeta{})
	return res.RowsAffected, res.Error
}

func (r *articleRepo) IncrementLikes(ctx context.Context, id string) (int64, error) {
	res := r.db.WithContext(ctx).
		Model(&model.ArticleMeta{}).
		Where("id = ?", id).
		UpdateColumn("likes", gorm.Expr("likes + 1"))
	return res.RowsAffected, res.Error
}

func (r *articleRepo) RandomPublishedID(ctx context.Context) (string, error) {
	var id string
	err := r.db.WithContext(ctx).
		Model(&model.ArticleMeta{}).
		Where("published = ?", true).
		Select("id").
		Order("RANDOM()").
		Limit(1).
		Scan(&id).Error
	return id, err
}

func (r *articleRepo) CountPublished(ctx context.Context) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&model.ArticleMeta{}).Where("published = ?", true).Count(&n).Error
	return n, err
}

// ========== CommentRepo ==========

type commentRepo struct{ db *gorm.DB }

// NewCommentRepo 构造 GORM 版 CommentRepo。
func NewCommentRepo(db *gorm.DB) CommentRepo { return &commentRepo{db: db} }

func (r *commentRepo) ListByArticle(ctx context.Context, articleID string, limit int) ([]model.Comment, error) {
	var list []model.Comment
	err := r.db.WithContext(ctx).
		Where("article_id = ?", articleID).
		Order("created_at ASC").
		Limit(limit).
		Find(&list).Error
	return list, err
}

func (r *commentRepo) ListAll(ctx context.Context, limit int) ([]model.Comment, error) {
	var list []model.Comment
	err := r.db.WithContext(ctx).
		Preload("Article", func(db *gorm.DB) *gorm.DB { return db.Select("id", "title") }).
		Order("created_at DESC").
		Limit(limit).
		Find(&list).Error
	return list, err
}

func (r *commentRepo) DistinctGithubLogins(ctx context.Context) ([]string, error) {
	var logins []string
	err := r.db.WithContext(ctx).Model(&model.Comment{}).
		Where("github_login <> ''").
		Distinct().
		Pluck("github_login", &logins).Error
	return logins, err
}

func (r *commentRepo) GuestNameEmails(ctx context.Context) ([]model.Comment, error) {
	var list []model.Comment
	err := r.db.WithContext(ctx).
		Select("author", "email").
		Where("github_login = ''").
		Find(&list).Error
	return list, err
}

func (r *commentRepo) FindRecentByIdentity(ctx context.Context, articleID string, githubLogin, author, email string, since time.Time) (bool, error) {
	db := r.db.WithContext(ctx).Model(&model.Comment{}).
		Where("article_id = ? AND created_at > ?", articleID, since)
	if githubLogin != "" {
		db = db.Where("github_login = ?", githubLogin)
	} else {
		db = db.Where("author = ? AND email = ?", author, email)
	}
	var n int64
	if err := db.Limit(1).Count(&n).Error; err != nil {
		return false, err
	}
	return n > 0, nil
}

func (r *commentRepo) Create(ctx context.Context, c *model.Comment) error {
	return r.db.WithContext(ctx).Create(c).Error
}

func (r *commentRepo) Delete(ctx context.Context, id string) error {
	return r.db.WithContext(ctx).Delete(&model.Comment{}, "id = ?", id).Error
}

// ========== SettingRepo ==========

type settingRepo struct{ db *gorm.DB }

// NewSettingRepo 构造 GORM 版 SettingRepo。
func NewSettingRepo(db *gorm.DB) SettingRepo { return &settingRepo{db: db} }

func (r *settingRepo) GetMany(ctx context.Context, keys []string) (map[string]string, error) {
	var rows []model.Setting
	err := r.db.WithContext(ctx).Where("`key` IN ?", keys).Find(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make(map[string]string, len(rows))
	for _, row := range rows {
		out[row.Key] = row.Value
	}
	return out, nil
}

func (r *settingRepo) GetAll(ctx context.Context) (map[string]string, error) {
	var rows []model.Setting
	err := r.db.WithContext(ctx).Find(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make(map[string]string, len(rows))
	for _, row := range rows {
		out[row.Key] = row.Value
	}
	return out, nil
}

func (r *settingRepo) Upsert(ctx context.Context, key, value string) error {
	return r.db.WithContext(ctx).
		Exec("INSERT INTO settings (`key`, `value`, `updated_at`) VALUES (?, ?, CURRENT_TIMESTAMP) "+
			"ON CONFLICT(`key`) DO UPDATE SET `value` = excluded.`value`, `updated_at` = CURRENT_TIMESTAMP",
			key, value).Error
}

func (r *settingRepo) Delete(ctx context.Context, key string) error {
	return r.db.WithContext(ctx).Where("`key` = ?", key).Delete(&model.Setting{}).Error
}

// ========== MusicRepo ==========

type musicRepo struct{ db *gorm.DB }

// NewMusicRepo 构造 GORM 版 MusicRepo。
func NewMusicRepo(db *gorm.DB) MusicRepo { return &musicRepo{db: db} }

func (r *musicRepo) Get(ctx context.Context) (*model.MusicConfig, error) {
	var m model.MusicConfig
	err := r.db.WithContext(ctx).First(&m, "id = ?", 1).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return &model.MusicConfig{ID: 1}, nil
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

func (r *musicRepo) Save(ctx context.Context, m *model.MusicConfig) error {
	m.ID = 1
	return r.db.WithContext(ctx).Save(m).Error
}
