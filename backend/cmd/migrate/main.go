// 数据迁移工具：旧 Prisma/Next.js SQLite → 新 Go 架构。
//
// 迁移内容：
//  1. Article 表正文 → data/posts/<id>.md（YAML Frontmatter + Markdown 正文），
//     元数据写入新库 article_metas；
//  2. User（密码哈希 scrypt 格式与 Go 端一致，旧密码可直接登录）；
//  3. Comment（评论随文章外键关联）；
//  4. Setting（站点设置原样迁移）；
//     - netease_cookie / music_playlist_id / music_tracks 迁入 music_config 单例表；
//     - music_tracks 中的旧流代理 URL（/api/music/stream?id=）自动归一化为纯曲目数据。
//
// 用法：
//
//	go run ./cmd/migrate -src /path/to/old/custom.db -db ./data/ming.db -data ./data
package main

import (
	"database/sql/driver"
	"encoding/json"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/glebarez/sqlite"
	"gopkg.in/yaml.v3"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"ming-blog/backend/internal/model"
)

// Value 实现 driver.Valuer（GORM 读写双向要求）。
func (f flexTime) Value() (driver.Value, error) { return f.Time, nil }

// flexTime 弹性时间扫描：Prisma SQLite 的 DateTime 可能存为
// epoch 毫秒（INTEGER）或 ISO 字符串（TEXT），两者都要兼容。
type flexTime struct{ time.Time }

func (f *flexTime) Scan(v any) error {
	switch t := v.(type) {
	case int64:
		f.Time = time.UnixMilli(t)
	case float64:
		f.Time = time.UnixMilli(int64(t))
	case time.Time:
		f.Time = t
	case []byte:
		return f.parseString(string(t))
	case string:
		return f.parseString(t)
	case nil:
		f.Time = time.Now()
	}
	return nil
}

func (f *flexTime) parseString(s string) error {
	s = strings.TrimSpace(s)
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339, "2006-01-02 15:04:05.000", "2006-01-02 15:04:05", "2006-01-02"} {
		if t, err := time.Parse(layout, s); err == nil {
			f.Time = t
			return nil
		}
	}
	if n, err := strconv.ParseInt(s, 10, 64); err == nil {
		f.Time = time.UnixMilli(n)
		return nil
	}
	return fmt.Errorf("无法解析时间: %q", s)
}

// 旧库表结构（Prisma 命名：首字母大写表名）。
type oldArticle struct {
	ID        string   `gorm:"column:id"`
	Title     string   `gorm:"column:title"`
	PageTitle string   `gorm:"column:pageTitle"`
	Slug      *string  `gorm:"column:slug"`
	Summary   string   `gorm:"column:summary"`
	Content   string   `gorm:"column:content"`
	Category  string   `gorm:"column:category"`
	Tags      string   `gorm:"column:tags"`
	Likes     int      `gorm:"column:likes"`
	Published bool     `gorm:"column:published"`
	CreatedAt flexTime `gorm:"column:createdAt"`
	UpdatedAt flexTime `gorm:"column:updatedAt"`
}

func (oldArticle) TableName() string { return "Article" }

type oldUser struct {
	ID           string   `gorm:"column:id"`
	Username     string   `gorm:"column:username"`
	PasswordHash string   `gorm:"column:passwordHash"`
	CreatedAt    flexTime `gorm:"column:createdAt"`
	UpdatedAt    flexTime `gorm:"column:updatedAt"`
}

func (oldUser) TableName() string { return "User" }

type oldComment struct {
	ID          string   `gorm:"column:id"`
	ArticleID   string   `gorm:"column:articleId"`
	Author      string   `gorm:"column:author"`
	Email       string   `gorm:"column:email"`
	Website     string   `gorm:"column:website"`
	Avatar      string   `gorm:"column:avatar"`
	GithubLogin string   `gorm:"column:githubLogin"`
	Content     string   `gorm:"column:content"`
	CreatedAt   flexTime `gorm:"column:createdAt"`
}

func (oldComment) TableName() string { return "Comment" }

type oldSetting struct {
	Key   string `gorm:"column:key"`
	Value string `gorm:"column:value"`
}

func (oldSetting) TableName() string { return "Setting" }

func main() {
	src := flag.String("src", "", "旧 Prisma SQLite 数据库路径（如 db/custom.db）")
	dbPath := flag.String("db", "./data/ming.db", "新 SQLite 数据库路径")
	dataDir := flag.String("data", "./data", "数据目录（posts/uploads 输出位置）")
	flag.Parse()

	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, nil)))
	if *src == "" {
		fmt.Println("用法: migrate -src <旧库路径> [-db 新库路径] [-data 数据目录]")
		os.Exit(1)
	}
	if _, err := os.Stat(*src); err != nil {
		slog.Error("旧库不存在", "src", *src)
		os.Exit(1)
	}

	// ---------- 打开旧库（只读） ----------
	oldDB, err := gorm.Open(sqlite.Open(*src+"?mode=ro"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		slog.Error("打开旧库失败", "err", err)
		os.Exit(1)
	}

	// ---------- 打开新库 ----------
	postsDir := filepath.Join(*dataDir, "posts")
	uploadsDir := filepath.Join(*dataDir, "uploads")
	for _, dir := range []string{*dataDir, postsDir, uploadsDir, filepath.Dir(*dbPath)} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			slog.Error("创建目录失败", "dir", dir, "err", err)
			os.Exit(1)
		}
	}
	newDB, err := gorm.Open(sqlite.Open(*dbPath), &gorm.Config{Logger: logger.Default.LogMode(logger.Warn)})
	if err != nil {
		slog.Error("打开新库失败", "err", err)
		os.Exit(1)
	}
	if err := newDB.AutoMigrate(model.AllModels()...); err != nil {
		slog.Error("新库迁移失败", "err", err)
		os.Exit(1)
	}

	counts := map[string]int{}

	// ---------- 1. 文章：正文 → Markdown 文件；元数据 → article_metas ----------
	var articles []oldArticle
	if err := oldDB.Find(&articles).Error; err != nil {
		slog.Error("读取旧文章失败", "err", err)
		os.Exit(1)
	}
	for _, a := range articles {
		meta := &model.ArticleMeta{
			ID:        a.ID,
			Slug:      a.Slug,
			Title:     a.Title,
			PageTitle: a.PageTitle,
			Summary:   a.Summary,
			Category:  a.Category,
			Tags:      a.Tags,
			Published: a.Published,
			Likes:     a.Likes,
			CreatedAt: a.CreatedAt.Time,
			UpdatedAt: a.UpdatedAt.Time,
		}
		doc := marshalPost(meta, a.Content)
		if err := os.WriteFile(filepath.Join(postsDir, a.ID+".md"), doc, 0o644); err != nil {
			slog.Error("写入文章文件失败", "id", a.ID, "err", err)
			os.Exit(1)
		}
		if err := newDB.Create(meta).Error; err != nil {
			slog.Error("写入文章元数据失败", "id", a.ID, "err", err)
			os.Exit(1)
		}
		counts["articles"]++
	}

	// ---------- 2. 用户（密码哈希兼容） ----------
	var users []oldUser
	if err := oldDB.Find(&users).Error; err != nil {
		slog.Warn("读取旧用户失败（跳过）", "err", err)
	} else {
		for _, u := range users {
			row := &model.User{ID: u.ID, Username: u.Username, PasswordHash: u.PasswordHash, CreatedAt: u.CreatedAt.Time, UpdatedAt: u.UpdatedAt.Time}
			if err := newDB.Create(row).Error; err != nil {
				slog.Warn("写入用户失败（跳过）", "username", u.Username, "err", err)
				continue
			}
			counts["users"]++
		}
	}

	// ---------- 3. 评论 ----------
	var comments []oldComment
	if err := oldDB.Find(&comments).Error; err != nil {
		slog.Warn("读取旧评论失败（跳过）", "err", err)
	} else {
		for _, c := range comments {
			row := &model.Comment{
				ID: c.ID, ArticleID: c.ArticleID, Author: c.Author, Email: c.Email,
				Website: c.Website, Avatar: c.Avatar, GithubLogin: c.GithubLogin,
				Content: c.Content, CreatedAt: c.CreatedAt.Time,
			}
			if err := newDB.Create(row).Error; err != nil {
				// 文章被删除导致的孤儿评论：跳过
				slog.Warn("写入评论失败（跳过）", "id", c.ID, "err", err)
				continue
			}
			counts["comments"]++
		}
	}

	// ---------- 4. 设置（音乐相关键迁入 music_config） ----------
	var settings []oldSetting
	if err := oldDB.Find(&settings).Error; err != nil {
		slog.Warn("读取旧设置失败（跳过）", "err", err)
	} else {
		musicCfg := &model.MusicConfig{ID: 1}
		for _, s := range settings {
			switch s.Key {
			case "netease_cookie":
				musicCfg.Cookie = s.Value
				continue
			case "music_playlist_id":
				musicCfg.PlaylistID = s.Value
				continue
			case "music_tracks":
				musicCfg.Tracks = normalizeOldTracks(s.Value)
				continue
			}
			row := &model.Setting{Key: s.Key, Value: s.Value, UpdatedAt: time.Now()}
			if err := newDB.Create(row).Error; err != nil {
				slog.Warn("写入设置失败（跳过）", "key", s.Key, "err", err)
				continue
			}
			counts["settings"]++
		}
		musicCfg.UpdatedAt = time.Now()
		if musicCfg.Cookie != "" || musicCfg.PlaylistID != "" || musicCfg.Tracks != "" {
			if err := newDB.Save(musicCfg).Error; err != nil {
				slog.Warn("写入音乐配置失败", "err", err)
			} else {
				counts["musicConfig"]++
			}
		}
	}

	slog.Info("迁移完成",
		"articles", counts["articles"],
		"users", counts["users"],
		"comments", counts["comments"],
		"settings", counts["settings"],
		"musicConfig", counts["musicConfig"],
		"postsDir", postsDir,
		"newDB", *dbPath,
	)
	fmt.Println("\n下一步：")
	fmt.Println("  1. 启动后端： go run ./cmd/server（启动时自动以 Markdown 文件为准对账索引）")
	fmt.Println("  2. 旧密码哈希保持兼容，管理员无需重置密码")
}

// postFM 迁移输出的 Frontmatter 结构（与 service 层字段一致）。
type postFM struct {
	ID        string    `yaml:"id"`
	Title     string    `yaml:"title"`
	PageTitle string    `yaml:"pageTitle,omitempty"`
	Slug      *string   `yaml:"slug,omitempty"`
	Summary   string    `yaml:"summary,omitempty"`
	Category  string    `yaml:"category"`
	Tags      string    `yaml:"tags,omitempty"`
	Published bool      `yaml:"published"`
	CreatedAt time.Time `yaml:"createdAt"`
	UpdatedAt time.Time `yaml:"updatedAt"`
}

// marshalPost 与 service 层同构：yaml.Marshal 生成 Frontmatter（保证合法 YAML）+ 正文。
func marshalPost(m *model.ArticleMeta, content string) []byte {
	fm := postFM{
		ID:        m.ID,
		Title:     m.Title,
		PageTitle: m.PageTitle,
		Slug:      m.Slug,
		Summary:   m.Summary,
		Category:  m.Category,
		Tags:      m.Tags,
		Published: m.Published,
		CreatedAt: m.CreatedAt,
		UpdatedAt: m.UpdatedAt,
	}
	y, err := yaml.Marshal(fm)
	if err != nil {
		y = []byte("id: " + m.ID + "\ntitle: " + m.Title + "\n")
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

// normalizeOldTracks 旧歌单 JSON（[{name, artist, cover, url}]）→ 新结构（去掉 url 流代理地址）。
func normalizeOldTracks(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	var rows []struct {
		ID     any    `json:"id"`
		Name   string `json:"name"`
		Artist string `json:"artist"`
		Cover  string `json:"cover"`
		URL    string `json:"url"`
	}
	if err := json.Unmarshal([]byte(raw), &rows); err != nil {
		slog.Warn("旧歌单 JSON 解析失败（忽略曲目）", "err", err)
		return ""
	}
	type track struct {
		ID     int    `json:"id"`
		Name   string `json:"name"`
		Artist string `json:"artist"`
		Cover  string `json:"cover"`
	}
	out := make([]track, 0, len(rows))
	for _, r := range rows {
		id := 0
		switch v := r.ID.(type) {
		case float64:
			id = int(v)
		case string:
			fmt.Sscanf(v, "%d", &id)
		}
		// 旧 url 形如 /api/music/stream?id=<数字ID>：从中还原网易歌曲 ID
		if id == 0 {
			if idx := strings.Index(r.URL, "id="); idx >= 0 {
				fmt.Sscanf(r.URL[idx+3:], "%d", &id)
			}
		}
		if r.Name == "" {
			continue
		}
		out = append(out, track{ID: id, Name: r.Name, Artist: r.Artist, Cover: r.Cover})
	}
	if len(out) == 0 {
		return ""
	}
	data, _ := json.Marshal(out)
	return string(data)
}
