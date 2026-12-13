package service

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"

	"ming-blog/backend/internal/errs"
	"ming-blog/backend/internal/repo"
)

// ---------- 公开设置键（与原实现完全一致；music_playlist_id / music_tracks 迁入音乐配置表） ----------

// SiteKeys 公开且可编辑的设置项（全站均为公开信息，无敏感值）。
var SiteKeys = []string{
	// 基础信息
	"site_title", "site_subtitle", "author_name", "author_bio", "site_established",
	// 首页大图
	"hero_title", "hero_desc", "hero_label", "hero_label_mode", "hero_cta",
	"hero_image", "hero_images", "hero_autoplay", "hero_interval", "hero_height",
	"hero_overlay", "hero_typewriter", "hero_cover_enabled",
	// 首页
	"announcement", "announcement_speed", "show_stats", "home_style", "friends_title",
	// 文章页
	"article_suffix", "article_readtime_enabled", "toc_enabled",
	// 404 页面
	"notfound_text", "notfound_code", "notfound_title", "notfound_hint", "notfound_button", "notfound_logo",
	// 交互功能
	"rightclick_enabled", "backtop_enabled", "progress_enabled", "search_placeholder", "search_hot",
	// 彩蛋玩法
	"quotes_enabled", "quotes", "egg_konami_enabled", "egg_konami_text", "click_effect_enabled", "title_away_text",
	// 社交
	"social_links", "social_display", "social_github", "social_email", "social_bilibili", "social_x",
	// 页脚
	"footer_links", "footer_powered_enabled", "friends", "footer_text", "footer_copyright", "icp_number",
	// 关于页
	"about_enabled", "about_title", "about_quote", "about_avatar", "about_intro",
	"about_stack_title", "about_skills", "about_timezone", "about_timeline_title", "about_timeline", "about_sections",
	// 评论
	"comments_enabled", "author_github", "like_enabled",
	// 音乐播放（开关与展示位置；歌单数据在音乐配置模块）
	"music_enabled", "music_display",
	// 照片墙
	"photos_enabled", "photos_data",
}

// SiteKeySet 快速查找。
var SiteKeySet = func() map[string]bool {
	m := make(map[string]bool, len(SiteKeys))
	for _, k := range SiteKeys {
		m[k] = true
	}
	return m
}()

// Limits 字段长度限制（未列出的默认 200）。
var Limits = map[string]int{
	"announcement": 600, "friends": 2000, "hero_desc": 300, "author_bio": 300,
	"hero_image": 500, "hero_images": 4000, "footer_text": 300, "site_subtitle": 200,
	"footer_copyright": 200, "article_suffix": 200, "toc_enabled": 3, "social_display": 10,
	"footer_powered_enabled": 3, "hero_cover_enabled": 3, "about_sections": 12000,
	"notfound_text": 200, "notfound_code": 20, "notfound_title": 60, "notfound_hint": 60,
	"notfound_button": 20, "notfound_logo": 500, "search_placeholder": 100, "search_hot": 200,
	"social_links": 4000, "footer_links": 2000, "about_title": 60, "about_quote": 200,
	"about_avatar": 500, "about_intro": 6000, "about_stack_title": 40, "about_skills": 3000,
	"about_timezone": 60, "about_timeline_title": 40, "about_timeline": 4000, "author_github": 60,
	"quotes": 2000, "egg_konami_text": 200, "title_away_text": 60, "friends_title": 100,
	"hero_cta": 40, "hero_label_mode": 20, "icp_number": 100, "like_enabled": 3,
	"music_enabled": 3, "music_display": 12, "photos_enabled": 3, "photos_data": 60000,
}

// ---------- URL 安全清洗（防存储型 XSS / javascript: 注入） ----------

// urlKeys 纯 URL 字段：只允许 http(s) / mailto / 站内相对路径。
var urlKeys = map[string]bool{"hero_image": true, "notfound_logo": true, "about_avatar": true}

// jsonUrlKeys JSON 结构字段：递归清洗 url / icon / cover / avatar / image / photo 属性。
var jsonUrlKeys = map[string]bool{
	"hero_images": true, "social_links": true, "footer_links": true, "photos_data": true,
}

var urlSchemeRE = regexp.MustCompile(`^(https?://|mailto:|/)`)

func sanitizeURL(raw string) string {
	t := strings.TrimSpace(raw)
	if t == "" {
		return ""
	}
	if urlSchemeRE.MatchString(t) {
		return t
	}
	return "" // javascript: / data: / vbscript: 等一律丢弃
}

func sanitizeJSONURLs(value any) any {
	switch v := value.(type) {
	case string:
		return v
	case []any:
		for i := range v {
			v[i] = sanitizeJSONURLs(v[i])
		}
		return v
	case map[string]any:
		for k, item := range v {
			if isURLProp(k) {
				if s, ok := item.(string); ok {
					v[k] = sanitizeURL(s)
					continue
				}
			}
			v[k] = sanitizeJSONURLs(item)
		}
		return v
	default:
		return value
	}
}

func isURLProp(k string) bool {
	switch strings.ToLower(k) {
	case "url", "icon", "cover", "avatar", "image", "photo", "logo":
		return true
	}
	return false
}

func sanitizeSettingValue(key, value string) string {
	if urlKeys[key] {
		return sanitizeURL(value)
	}
	if jsonUrlKeys[key] {
		var parsed any
		if err := json.Unmarshal([]byte(value), &parsed); err != nil {
			return value // 非法 JSON 原样返回，前台解析有兜底
		}
		out, err := json.Marshal(sanitizeJSONURLs(parsed))
		if err != nil {
			return value
		}
		return string(out)
	}
	return value
}

// ---------- SettingSvc ----------

// GithubSetting GitHub OAuth 应用配置。
type GithubSetting struct {
	ClientID     string
	ClientSecret string
}

// SettingSvc 站点设置业务接口。
type SettingSvc interface {
	Public(ctx context.Context) (map[string]string, error)
	Save(ctx context.Context, values map[string]string) error
	GetOne(ctx context.Context, key string) (string, error)
	GithubConfig(ctx context.Context) (*GithubSetting, error)
	SaveGithubConfig(ctx context.Context, clientID, clientSecret string) error
	AdminPath(ctx context.Context) string
	SaveAdminPath(ctx context.Context, path string) error
}

type settingService struct {
	repo repo.SettingRepo
}

// NewSettingService 构造。
func NewSettingService(repo repo.SettingRepo) SettingSvc { return &settingService{repo: repo} }

// Public 公开设置（只返回白名单键；no-store 由 Handler 设置响应头保证）。
func (s *settingService) Public(ctx context.Context) (map[string]string, error) {
	return s.repo.GetMany(ctx, SiteKeys)
}

// Save 批量保存（需登录；未知键静默跳过，长度限制与 URL 清洗同原实现）。
func (s *settingService) Save(ctx context.Context, values map[string]string) error {
	for key, value := range values {
		if !SiteKeySet[key] {
			continue
		}
		limit := 200
		if v, ok := Limits[key]; ok {
			limit = v
		}
		if len(value) > limit {
			value = value[:limit]
		}
		if err := s.repo.Upsert(ctx, key, sanitizeSettingValue(key, value)); err != nil {
			return err
		}
	}
	return nil
}

// GetOne 读取单个键（含非公开键，如 admin_path）。
func (s *settingService) GetOne(ctx context.Context, key string) (string, error) {
	m, err := s.repo.GetMany(ctx, []string{key})
	if err != nil {
		return "", err
	}
	return m[key], nil
}

// GithubConfig 读取 GitHub OAuth 配置（secret 永不出设置表，除非本方法被内部调用）。
func (s *settingService) GithubConfig(ctx context.Context) (*GithubSetting, error) {
	m, err := s.repo.GetMany(ctx, []string{"github_client_id", "github_client_secret"})
	if err != nil {
		return nil, err
	}
	return &GithubSetting{ClientID: m["github_client_id"], ClientSecret: m["github_client_secret"]}, nil
}

// SaveGithubConfig 保存 OAuth 配置；secret 为空时保留旧值（打码编辑）。
func (s *settingService) SaveGithubConfig(ctx context.Context, clientID, clientSecret string) error {
	if len(clientID) > 200 {
		return errs.BadRequest("内容过长")
	}
	if len(clientSecret) > 200 {
		return errs.BadRequest("内容过长")
	}
	if err := s.repo.Upsert(ctx, "github_client_id", clientID); err != nil {
		return err
	}
	if clientSecret != "" {
		return s.repo.Upsert(ctx, "github_client_secret", clientSecret)
	}
	return nil
}
