package service

import (
	"context"
	"regexp"
	"strings"
	"time"

	"ming-blog/backend/internal/crypto"
	"ming-blog/backend/internal/errs"
	"ming-blog/backend/internal/model"
	"ming-blog/backend/internal/repo"
)

const (
	commentContentLimit = 1000
	commentNameLimit    = 30
	commentEmailLimit   = 100
	commentWebsiteLimit = 200
)

var (
	emailRE   = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)
	websiteRE = regexp.MustCompile(`^(https?://|mailto:)`)
)

// CommentSvc 评论业务接口。
type CommentSvc interface {
	List(ctx context.Context, articleID string) ([]model.Comment, error)
	Post(ctx context.Context, in *CommentInput, gh *GithubIdentity) (*model.Comment, error)
	AdminList(ctx context.Context) ([]AdminComment, error)
	Delete(ctx context.Context, id string) error
}

// CommentInput 发表评论入参。
type CommentInput struct {
	ArticleID string
	Author    string
	Email     string
	Website   string
	Content   string
}

// AdminComment 后台评论行（含文章标题与邮箱）。
type AdminComment struct {
	ID           string    `json:"id"`
	ArticleID    string    `json:"articleId"`
	ArticleTitle string    `json:"articleTitle"`
	Author       string    `json:"author"`
	Email        string    `json:"email"`
	Website      string    `json:"website"`
	Avatar       string    `json:"avatar"`
	GithubLogin  string    `json:"githubLogin"`
	Content      string    `json:"content"`
	CreatedAt    time.Time `json:"createdAt"`
}

type commentService struct {
	comments repo.CommentRepo
	articles repo.ArticleMetaRepo
	auth     AuthSvc
	settings SettingSvc
}

// NewCommentService 构造（依赖注入文章仓储用于存在性校验与站长保留名）。
func NewCommentService(comments repo.CommentRepo, articles repo.ArticleMetaRepo, auth AuthSvc, settings SettingSvc) CommentSvc {
	return &commentService{comments: comments, articles: articles, auth: auth, settings: settings}
}

// List 文章评论（公开，正序；文章必须已发布）。
func (s *commentService) List(ctx context.Context, articleID string) ([]model.Comment, error) {
	if articleID == "" {
		return nil, errs.BadRequest("缺少文章参数")
	}
	article, err := s.articles.FindByID(ctx, articleID)
	if err != nil || !article.Published {
		return nil, errs.NotFound("文章不存在")
	}
	return s.comments.ListByArticle(ctx, articleID, 2000)
}

// Post 发表评论：GitHub 身份或游客（含三层防重名与 30 秒频控，与原实现一致）。
// 注：IP 级频控与 CSRF 由中间件完成。
func (s *commentService) Post(ctx context.Context, in *CommentInput, gh *GithubIdentity) (*model.Comment, error) {
	content := strings.TrimSpace(in.Content)
	if len(content) > commentContentLimit {
		content = content[:commentContentLimit]
	}
	if in.ArticleID == "" || content == "" {
		return nil, errs.BadRequest("评论内容不能为空")
	}

	article, err := s.articles.FindByID(ctx, in.ArticleID)
	if err != nil || !article.Published {
		return nil, errs.NotFound("文章不存在")
	}

	var author, email, website, avatar, githubLogin string
	if gh != nil {
		author = truncateRunes(firstNonEmpty(gh.Name, gh.Login), commentNameLimit)
		avatar = truncateRunes(gh.Avatar, 500)
		githubLogin = truncateRunes(gh.Login, 60)
	} else {
		author = truncateRunes(strings.TrimSpace(in.Author), commentNameLimit)
		email = truncateRunes(strings.TrimSpace(in.Email), commentEmailLimit)
		website = truncateRunes(strings.TrimSpace(in.Website), commentWebsiteLimit)
		if author == "" {
			return nil, errs.BadRequest("请填写名称")
		}
		if email == "" {
			return nil, errs.BadRequest("请填写邮箱（不公开显示）")
		}
		if !emailRE.MatchString(email) {
			return nil, errs.BadRequest("邮箱格式不正确")
		}
		if website != "" && !websiteRE.MatchString(website) {
			website = "https://" + website
		}
	}

	nameLower := strings.ToLower(author)

	// ① 游客不可冒用任何 GitHub 登录用户的名称
	if gh == nil {
		logins, err := s.comments.DistinctGithubLogins(ctx)
		if err != nil {
			return nil, err
		}
		for _, l := range logins {
			if strings.EqualFold(l, nameLower) {
				return nil, errs.BadRequest("该名称已被 GitHub 用户使用，请换一个或使用 GitHub 登录")
			}
		}
	}

	// ② 站长保留名：后台账号用户名 + 站长 GitHub 用户名（author_github 设置）
	reserved := map[string]bool{}
	if adminName, err := s.auth.AdminUsername(ctx); err == nil && adminName != "" {
		reserved[strings.ToLower(adminName)] = true
	}
	ownerGh := ""
	if v, err := s.settings.GetOne(ctx, "author_github"); err == nil {
		ownerGh = strings.ToLower(strings.TrimSpace(v))
	}
	if ownerGh != "" {
		reserved[ownerGh] = true
	}
	if gh == nil && reserved[nameLower] {
		return nil, errs.BadRequest("该名称已被站长保留，请换一个")
	}
	// GitHub 登录名恰与站长账号重名时也不放行（防冒充站长）
	if gh != nil && reserved[strings.ToLower(gh.Login)] && strings.ToLower(gh.Login) != ownerGh {
		return nil, errs.Forbidden("该 GitHub 用户名与站长账号重名，暂不允许评论")
	}

	// ③ 游客名与邮箱绑定：同名不同邮箱拒绝；同名同邮箱视为本人
	if gh == nil {
		guests, err := s.comments.GuestNameEmails(ctx)
		if err != nil {
			return nil, err
		}
		for _, g := range guests {
			if strings.EqualFold(g.Author, nameLower) &&
				!strings.EqualFold(strings.TrimSpace(g.Email), strings.ToLower(email)) {
				return nil, errs.BadRequest("该名称已被其他邮箱占用；请换名称，或使用当初的邮箱证明身份")
			}
		}
	}

	// ④ 同一身份 30 秒内只能发一条
	recent, err := s.comments.FindRecentByIdentity(ctx, in.ArticleID, githubLogin, author, email, time.Now().Add(-30*time.Second))
	if err != nil {
		return nil, err
	}
	if recent {
		return nil, errs.TooManyRequests("发表太快了，休息一下吧")
	}

	created := &model.Comment{
		ID:          crypto.NewID(),
		ArticleID:   in.ArticleID,
		Author:      author,
		Email:       email,
		Website:     website,
		Avatar:      avatar,
		GithubLogin: githubLogin,
		Content:     content,
	}
	if err := s.comments.Create(ctx, created); err != nil {
		return nil, err
	}
	created.Email = "" // 公开返回一律不带邮箱
	return created, nil
}

// AdminList 后台评论列表（含邮箱与文章标题）。
func (s *commentService) AdminList(ctx context.Context) ([]AdminComment, error) {
	list, err := s.comments.ListAll(ctx, 500)
	if err != nil {
		return nil, err
	}
	out := make([]AdminComment, 0, len(list))
	for _, c := range list {
		title := "（已删除）"
		if c.Article.Title != "" {
			title = c.Article.Title
		}
		out = append(out, AdminComment{
			ID: c.ID, ArticleID: c.ArticleID, ArticleTitle: title,
			Author: c.Author, Email: c.Email, Website: c.Website,
			Avatar: c.Avatar, GithubLogin: c.GithubLogin, Content: c.Content,
			CreatedAt: c.CreatedAt,
		})
	}
	return out, nil
}

// Delete 删除评论。
func (s *commentService) Delete(ctx context.Context, id string) error {
	return s.comments.Delete(ctx, id)
}

// ---------- 工具 ----------

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// truncateRunes 按字符截断（中文友好）。
func truncateRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}
