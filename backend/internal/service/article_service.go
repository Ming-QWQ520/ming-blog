// Package service 业务逻辑层。
//
// article_service 是本次重构的核心：文章正文保存在本地 Markdown 文件
// （<postsDir>/<id>.md，含 YAML Frontmatter），SQLite 只存索引/元数据。
//   - Frontmatter 解析 / 写入：gopkg.in/yaml.v3
//   - 并发读写：sync.RWMutex 保护 .md 文件
//   - 一致性：每次写文件后同步 SQLite（UpsertPreserveLikes）；启动时全量对账；
//     点赞数只存 SQLite，绝不写回 Frontmatter。
package service

import (
        "context"
        "fmt"
        "log/slog"
        "os"
        "path/filepath"
        "regexp"
        "strings"
        "sync"
        "time"

        "gopkg.in/yaml.v3"

        "ming-blog/backend/internal/crypto"
        "ming-blog/backend/internal/errs"
        "ming-blog/backend/internal/model"
        "ming-blog/backend/internal/repo"
)

// Revalidator ISR 刷新回调：文章变更后通知 Next 重新生成静态页。
type Revalidator interface {
        Revalidate(paths ...string)
}

// ArticleSvc 文章业务接口（Handler 层依赖此接口，而非实现）。
type ArticleSvc interface {
        SyncFromFiles(ctx context.Context) (int, error)
        List(ctx context.Context, q ArticleQuery) (*ArticleListResult, error)
        Get(ctx context.Context, key string, includeDrafts bool) (*ArticleFull, error)
        GetMeta(ctx context.Context, key string) (*model.ArticleMeta, error)
        Create(ctx context.Context, in ArticleInput) (*model.ArticleMeta, error)
        Update(ctx context.Context, id string, in ArticleInput) (*model.ArticleMeta, error)
        Delete(ctx context.Context, id string) error
        Like(ctx context.Context, key string) (*model.ArticleMeta, error)
        Random(ctx context.Context) (*RandomArticle, error)
}

// ArticleQuery 列表查询参数。
type ArticleQuery struct {
        Page          int
        Size          int
        Keyword       string
        Category      string
        Tag           string
        IncludeDrafts bool // 管理员可见草稿
}

// ArticleListResult 分页结果。
type ArticleListResult struct {
        List  []model.ArticleMeta `json:"list"`
        Total int64               `json:"total"`
        Page  int                 `json:"page"`
        Size  int                 `json:"size"`
}

// ArticleFull 元数据 + 正文。
type ArticleFull struct {
        model.ArticleMeta
        Content string `json:"content"`
}

// RandomArticle 随机文章跳转信息。
type RandomArticle struct {
        ID    string  `json:"id"`
        Slug  *string `json:"slug"`
        Title string  `json:"title"`
}

// ArticleInput 创建/更新入参（指针字段 = 未提交不覆盖，与原实现语义一致）。
type ArticleInput struct {
        Title     *string
        PageTitle *string
        Slug      *string
        Summary   *string
        Content   *string
        Category  *string
        Tags      *string
        Published *bool
}

// ---------- Frontmatter ----------

type postFrontmatter struct {
        ID        string    `yaml:"id"`
        Title     string    `yaml:"title"`
        PageTitle string    `yaml:"pageTitle"`
        Slug      *string   `yaml:"slug"`
        Summary   string    `yaml:"summary"`
        Category  string    `yaml:"category"`
        Tags      string    `yaml:"tags"`
        Published *bool     `yaml:"published"`
        CreatedAt time.Time `yaml:"createdAt"`
        UpdatedAt time.Time `yaml:"updatedAt"`
}

// articleService 实现。
type articleService struct {
        mu    sync.RWMutex // 保护 data/posts 下的 .md 文件
        repo  repo.ArticleMetaRepo
        reval Revalidator
        dir   string
}

// NewArticleService 构造（依赖注入 repo 接口与 ISR 回调）。
func NewArticleService(repo repo.ArticleMetaRepo, dir string, reval Revalidator) ArticleSvc {
        return &articleService{repo: repo, dir: dir, reval: reval}
}

// ---------- 文件读写（RWMutex） ----------

// postPath 文件路径（ID 只允许小写字母数字，防路径穿越）。
func (s *articleService) postPath(id string) (string, error) {
        if !articleIDRE.MatchString(id) {
                return "", errs.BadRequest("非法文章 ID")
        }
        return filepath.Join(s.dir, id+".md"), nil
}

var articleIDRE = regexp.MustCompile(`^[a-z0-9]{6,40}$`)

// readPost 读取单个 Markdown 文件并解析 Frontmatter（读锁）。
func (s *articleService) readPost(id string) (*postFrontmatter, string, error) {
        path, err := s.postPath(id)
        if err != nil {
                return nil, "", err
        }
        s.mu.RLock()
        defer s.mu.RUnlock()
        data, err := os.ReadFile(path)
        if err != nil {
                return nil, "", err
        }
        return parsePost(data)
}

// writePost 原子写入 Markdown 文件（写锁：临时文件 + rename）。
func (s *articleService) writePost(m *model.ArticleMeta, content string) error {
        path, err := s.postPath(m.ID)
        if err != nil {
                return err
        }
        doc := marshalPost(m, content)

        s.mu.Lock()
        defer s.mu.Unlock()
        if err := os.MkdirAll(s.dir, 0o755); err != nil {
                return err
        }
        tmp, err := os.CreateTemp(s.dir, ".tmp-*")
        if err != nil {
                return err
        }
        tmpName := tmp.Name()
        if _, err := tmp.Write(doc); err != nil {
                tmp.Close()
                os.Remove(tmpName)
                return err
        }
        if err := tmp.Close(); err != nil {
                os.Remove(tmpName)
                return err
        }
        if err := os.Rename(tmpName, path); err != nil {
                os.Remove(tmpName)
                return err
        }
        return nil
}

// deletePost 删除 Markdown 文件（写锁；文件不存在视为成功）。
func (s *articleService) deletePost(id string) error {
        path, err := s.postPath(id)
        if err != nil {
                return err
        }
        s.mu.Lock()
        defer s.mu.Unlock()
        if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
                return err
        }
        return nil
}

// parsePost 解析 Frontmatter（--- ... ---）与正文。
func parsePost(data []byte) (*postFrontmatter, string, error) {
        text := string(data)
        fm := &postFrontmatter{}
        content := text

        if strings.HasPrefix(text, "---") {
                rest := strings.TrimPrefix(text, "---")
                nl := strings.Index(rest, "\n")
                if nl >= 0 {
                        rest = rest[nl:]
                }
                end := indexFrontmatterEnd(rest)
                if end < 0 {
                        return nil, "", fmt.Errorf("frontmatter 未闭合: %s", trimHead(text, 20))
                }
                if err := yaml.Unmarshal([]byte(rest[:end]), fm); err != nil {
                        return nil, "", fmt.Errorf("frontmatter 解析失败: %w", err)
                }
                content = rest[end:]
                content = strings.TrimLeft(content, "\r\n")
        }
        if fm.Title == "" && fm.ID == "" {
                return nil, "", fmt.Errorf("frontmatter 缺少 title/id")
        }
        return fm, content, nil
}

// indexFrontmatterEnd 定位闭合 "---"（行首）。
func indexFrontmatterEnd(rest string) int {
        for _, lineEnd := range allLineStarts(rest) {
                line := rest[lineEnd:]
                if strings.HasPrefix(line, "---") {
                        tail := strings.TrimLeft(line[3:], "-")
                        tail = strings.TrimLeft(tail, " \t")
                        if tail == "" || tail[0] == '\n' || tail[0] == '\r' {
                                return lineEnd
                        }
                }
        }
        return -1
}

func allLineStarts(s string) []int {
        starts := []int{0}
        for i := 0; i < len(s); i++ {
                if s[i] == '\n' {
                        starts = append(starts, i+1)
                }
        }
        return starts
}

func trimHead(s string, n int) string {
        if len(s) <= n {
                return s
        }
        return s[:n]
}

// marshalPost 生成带 Frontmatter 的完整 Markdown 文档。
func marshalPost(m *model.ArticleMeta, content string) []byte {
        fm := postFrontmatter{
                ID:        m.ID,
                Title:     m.Title,
                PageTitle: m.PageTitle,
                Slug:      m.Slug,
                Summary:   m.Summary,
                Category:  m.Category,
                Tags:      m.Tags,
                Published: &m.Published,
                CreatedAt: m.CreatedAt,
                UpdatedAt: m.UpdatedAt,
        }
        y, err := yaml.Marshal(fm)
        if err != nil {
                // 理论不可达（纯标量字段）；兜底不致崩溃
                y = []byte("id: " + m.ID + "\n")
        }
        var b strings.Builder
        b.WriteString("---\n")
        b.Write(y)
        b.WriteString("---\n\n")
        b.WriteString(content)
        if !strings.HasSuffix(content, "\n") {
                b.WriteString("\n")
        }
        return []byte(b.String())
}

// ---------- 业务方法 ----------

// SyncFromFiles 启动对账：以 Markdown 文件为唯一真实来源，同步 SQLite 索引。
func (s *articleService) SyncFromFiles(ctx context.Context) (int, error) {
        s.mu.RLock()
        entries, err := os.ReadDir(s.dir)
        s.mu.RUnlock()
        if err != nil {
                if os.IsNotExist(err) {
                        return 0, nil
                }
                return 0, err
        }

        keepIDs := make([]string, 0, len(entries))
        for _, e := range entries {
                if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") {
                        continue
                }
                id := strings.TrimSuffix(e.Name(), ".md")
                if !articleIDRE.MatchString(id) {
                        slog.Warn("跳过非法命名的文章文件", "file", e.Name())
                        continue
                }
                fm, _, err := s.readPost(id)
                if err != nil {
                        slog.Warn("文章 Frontmatter 解析失败，已跳过", "file", e.Name(), "err", err)
                        continue
                }
                published := fm.Published == nil || *fm.Published
                meta := &model.ArticleMeta{
                        ID:        fm.ID,
                        Slug:      fm.Slug,
                        Title:     fm.Title,
                        PageTitle: fm.PageTitle,
                        Summary:   fm.Summary,
                        Category:  fm.Category,
                        Tags:      fm.Tags,
                        Published: published,
                        CreatedAt: fm.CreatedAt,
                        UpdatedAt: fm.UpdatedAt,
                }
                if err := s.repo.UpsertPreserveLikes(ctx, meta); err != nil {
                        return len(keepIDs), err
                }
                keepIDs = append(keepIDs, meta.ID)
        }

        // 文件已删除的文章：索引同步清理（评论级联删除）
        removed, err := s.repo.DeleteMissing(ctx, keepIDs)
        if err != nil {
                return len(keepIDs), err
        }
        if removed > 0 {
                slog.Info("清理无文件的文章索引", "count", removed)
        }
        return len(keepIDs), nil
}

// List 文章列表（管理员可见草稿）。关键词命中正文时通过文件扫描补齐结果。
func (s *articleService) List(ctx context.Context, q ArticleQuery) (*ArticleListResult, error) {
        // 公开访问：仅已发布；管理员会话（IncludeDrafts）：已发布 + 草稿全部可见（不做 published 过滤）
        var publishedFilter *bool
        if !q.IncludeDrafts {
                publishedOnly := true
                publishedFilter = &publishedOnly
        }
        contentIDs := []string(nil)

        if q.Keyword != "" {
                // SQLite 只存索引 —— 正文关键词需扫描 Markdown 文件（个人博客量级可接受）
                ids, err := s.searchContent(q.Keyword)
                if err != nil {
                        return nil, err
                }
                contentIDs = ids
        }

        // 空库 + 无过滤：直接返回空
        repoQ := repo.ArticleQuery{
                Page:      q.Page,
                Size:      q.Size,
                Keyword:   q.Keyword,
                Category:  q.Category,
                Tag:       q.Tag,
                IDs:       contentIDs,
                Published: publishedFilter,
        }
        list, total, err := s.repo.List(ctx, repoQ)
        if err != nil {
                return nil, err
        }
        page := q.Page
        if page < 1 {
                page = 1
        }
        size := q.Size
        if size < 1 {
                size = 20
        }
        return &ArticleListResult{List: list, Total: total, Page: page, Size: size}, nil
}

// searchContent 扫描所有 Markdown 正文，返回命中关键词的文章 ID。
func (s *articleService) searchContent(keyword string) ([]string, error) {
        s.mu.RLock()
        entries, err := os.ReadDir(s.dir)
        if err != nil {
                s.mu.RUnlock()
                if os.IsNotExist(err) {
                        return nil, nil
                }
                return nil, err
        }
        var ids []string
        for _, e := range entries {
                name := e.Name()
                if e.IsDir() || !strings.HasSuffix(name, ".md") {
                        continue
                }
                data, err := os.ReadFile(filepath.Join(s.dir, name))
                if err != nil {
                        continue
                }
                if strings.Contains(strings.ToLower(string(data)), strings.ToLower(keyword)) {
                        ids = append(ids, strings.TrimSuffix(name, ".md"))
                }
        }
        s.mu.RUnlock()
        return ids, nil
}

// Get 文章详情：id 或 slug 均可命中。
func (s *articleService) Get(ctx context.Context, key string, includeDrafts bool) (*ArticleFull, error) {
        meta, err := s.repo.FindByIDOrSlug(ctx, key)
        if err != nil {
                return nil, err
        }
        if meta == nil || (!meta.Published && !includeDrafts) {
                return nil, errs.NotFound("文章不存在")
        }
        _, content, err := s.readPost(meta.ID)
        if err != nil {
                // 索引存在但文件缺失：返回空正文（以文件为真实来源的容错降级）
                slog.Warn("文章文件缺失", "id", meta.ID, "err", err)
                content = ""
        }
        return &ArticleFull{ArticleMeta: *meta, Content: content}, nil
}

// GetMeta 仅元数据（SSR 页面判定/SEO 用，不读正文）。
func (s *articleService) GetMeta(ctx context.Context, key string) (*model.ArticleMeta, error) {
        meta, err := s.repo.FindByIDOrSlug(ctx, key)
        if err != nil {
                return nil, err
        }
        if meta == nil || !meta.Published {
                return nil, errs.NotFound("文章不存在")
        }
        return meta, nil
}

func derefStr(p *string, def string) string {
        if p == nil {
                return def
        }
        return *p
}

var slugRE = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$`)

// normalizeSlug 归一化 slug：去首尾中划线/下划线；空 → nil（用 id）。
func normalizeSlug(raw *string) (*string, string) {
        if raw == nil {
                return nil, ""
        }
        s := strings.TrimSpace(*raw)
        if s == "" {
                return nil, ""
        }
        s = strings.Trim(s, "-_")
        if s == "" {
                return nil, ""
        }
        if !slugRE.MatchString(s) {
                return nil, "链接名称只能使用字母、数字、中划线、下划线，以字母或数字开头，最长 64 字符"
        }
        return &s, ""
}

// Create 新建文章：写 Markdown 文件（真实来源）→ 同步 SQLite 索引 → 通知 ISR。
func (s *articleService) Create(ctx context.Context, in ArticleInput) (*model.ArticleMeta, error) {
        title := strings.TrimSpace(derefStr(in.Title, ""))
        if title == "" {
                return nil, errs.BadRequest("标题不能为空")
        }
        slug, msg := normalizeSlug(in.Slug)
        if msg != "" {
                return nil, errs.BadRequest(msg)
        }
        if slug != nil {
                if dup, err := s.repo.FindBySlug(ctx, *slug, ""); err != nil {
                        return nil, err
                } else if dup != nil {
                        return nil, errs.BadRequest(fmt.Sprintf("链接名称「%s」已被其他文章使用", *slug))
                }
        }

        now := time.Now()
        meta := &model.ArticleMeta{
                ID:        crypto.NewID(),
                Slug:      slug,
                Title:     title,
                PageTitle: strings.TrimSpace(derefStr(in.PageTitle, "")),
                Summary:   truncate(derefStr(in.Summary, ""), 500),
                Category:  strings.TrimSpace(derefStr(in.Category, "未分类")),
                Tags:      normalizeTags(derefStr(in.Tags, "")),
                Published: in.Published == nil || *in.Published,
                CreatedAt: now,
                UpdatedAt: now,
        }
        if meta.Category == "" {
                meta.Category = "未分类"
        }

        if err := s.writePost(meta, derefStr(in.Content, "")); err != nil {
                return nil, err
        }
        if err := s.repo.Create(ctx, meta); err != nil {
                // 文件已写、索引失败：回滚文件，保持两侧一致
                _ = s.deletePost(meta.ID)
                return nil, err
        }
        s.reval.Revalidate("/")
        return meta, nil
}

// Update 更新文章：合并指针字段 → 重写文件 → 同步索引。
func (s *articleService) Update(ctx context.Context, id string, in ArticleInput) (*model.ArticleMeta, error) {
        meta, err := s.repo.FindByID(ctx, id)
        if err != nil {
                return nil, errs.NotFound("文章不存在")
        }

        if in.Slug != nil {
                slug, msg := normalizeSlug(in.Slug)
                if msg != "" {
                        return nil, errs.BadRequest(msg)
                }
                if slug != nil && (meta.Slug == nil || *slug != *meta.Slug) {
                        if dup, err := s.repo.FindBySlug(ctx, *slug, id); err != nil {
                                return nil, err
                        } else if dup != nil {
                                return nil, errs.BadRequest(fmt.Sprintf("链接名称「%s」已被其他文章使用", *slug))
                        }
                }
                meta.Slug = slug
        }

        if in.Title != nil {
                if t := strings.TrimSpace(*in.Title); t != "" {
                        meta.Title = t
                }
        }
        if in.PageTitle != nil {
                meta.PageTitle = strings.TrimSpace(*in.PageTitle)
        }
        if in.Summary != nil {
                meta.Summary = truncate(*in.Summary, 500)
        }
        if in.Category != nil {
                meta.Category = strings.TrimSpace(*in.Category)
                if meta.Category == "" {
                        meta.Category = "未分类"
                }
        }
        if in.Tags != nil {
                meta.Tags = normalizeTags(*in.Tags)
        }
        if in.Published != nil {
                meta.Published = *in.Published
        }
        meta.UpdatedAt = time.Now()

        content := ""
        if in.Content != nil {
                content = *in.Content
        } else {
                _, content, _ = s.readPost(meta.ID)
        }

        if err := s.writePost(meta, content); err != nil {
                return nil, err
        }
        if err := s.repo.Update(ctx, meta); err != nil {
                return nil, err
        }
        key := meta.ID
        if meta.Slug != nil {
                key = *meta.Slug
        }
        s.reval.Revalidate("/", "/posts/"+key)
        return meta, nil
}

// Delete 删除文章：文件与索引同步删除，评论级联清理。
func (s *articleService) Delete(ctx context.Context, id string) error {
        meta, err := s.repo.FindByID(ctx, id)
        if err != nil {
                return errs.NotFound("文章不存在")
        }
        if err := s.repo.Delete(ctx, meta.ID); err != nil {
                return err
        }
        if err := s.deletePost(meta.ID); err != nil {
                // 索引已删、文件残留不阻塞响应，记日志便于人工清理
                slog.Warn("删除文章文件失败", "id", meta.ID, "err", err)
        }
        s.reval.Revalidate("/")
        return nil
}

// Like 点赞 +1（只写 SQLite；同 IP 频控在 Handler 层）。
func (s *articleService) Like(ctx context.Context, key string) (*model.ArticleMeta, error) {
        meta, err := s.repo.FindByIDOrSlug(ctx, key)
        if err != nil {
                return nil, err
        }
        if meta == nil {
                return nil, errs.NotFound("文章不存在")
        }
        if _, err := s.repo.IncrementLikes(ctx, meta.ID); err != nil {
                return nil, err
        }
        meta.Likes++
        return meta, nil
}

// Random 随机一篇已发布文章。
func (s *articleService) Random(ctx context.Context) (*RandomArticle, error) {
        count, err := s.repo.CountPublished(ctx)
        if err != nil {
                return nil, err
        }
        if count == 0 {
                return nil, errs.NotFound("暂无文章")
        }
        id, err := s.repo.RandomPublishedID(ctx)
        if err != nil || id == "" {
                return nil, errs.NotFound("暂无文章")
        }
        meta, err := s.repo.FindByID(ctx, id)
        if err != nil {
                return nil, errs.NotFound("暂无文章")
        }
        return &RandomArticle{ID: meta.ID, Slug: meta.Slug, Title: meta.Title}, nil
}

// ---------- 工具 ----------

func truncate(s string, n int) string {
        if len(s) <= n {
                return s
        }
        return s[:n]
}

// normalizeTags 兼容中英文逗号分隔，输出逗号连接（保持用户顺序，与原实现一致）。
func normalizeTags(raw string) string {
        parts := strings.FieldsFunc(raw, func(r rune) bool {
                return r == ',' || r == '，'
        })
        out := make([]string, 0, len(parts))
        for _, p := range parts {
                if t := strings.TrimSpace(p); t != "" {
                        out = append(out, t)
                }
        }
        return strings.Join(out, ",")
}
