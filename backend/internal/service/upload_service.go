package service

import (
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"ming-blog/backend/internal/errs"
)

// 上传安全（与原实现一致）：
//   - 白名单后缀 + 魔数（文件头）校验，防多态文件（HTML/脚本伪装成图片）
//   - UUID 重命名（防覆盖 / 防猜测） + 5MB 上限
//   - 读取/删除双层防路径穿越：UUID 正则白名单 + resolve 前缀校验

var (
	uploadExtRE   = regexp.MustCompile(`^\.(jpg|jpeg|png|webp|gif|avif)$`)
	uploadNameRE  = regexp.MustCompile(`(?i)^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpg|jpeg|png|webp|gif|avif)$`)
	uploadMimeMap = map[string]string{
		".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
		".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif",
	}
)

const uploadMaxSize = 5 * 1024 * 1024

// UploadSvc 图片上传业务接口。
type UploadSvc interface {
	List(ctx context.Context) ([]UploadFile, error)
	Save(ctx context.Context, fh *multipart.FileHeader) (*UploadFile, error)
	Open(ctx context.Context, name string) (*os.File, string, error)
	Delete(ctx context.Context, name string) error
}

// UploadFile 图片信息。
type UploadFile struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

type uploadService struct{ dir string }

// NewUploadService 构造。
func NewUploadService(dir string) UploadSvc { return &uploadService{dir: dir} }

// List 图片列表（图片本身即公开资源）。
func (s *uploadService) List(_ context.Context) ([]UploadFile, error) {
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		if os.IsNotExist(err) {
			return []UploadFile{}, nil
		}
		return nil, err
	}
	out := []UploadFile{}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		ext := strings.ToLower(filepath.Ext(e.Name()))
		if !uploadExtRE.MatchString(ext) {
			continue
		}
		out = append(out, UploadFile{Name: e.Name(), URL: "/api/uploads/" + e.Name()})
	}
	return out, nil
}

// Save 保存上传图片（魔数校验 + UUID 重命名）。
func (s *uploadService) Save(_ context.Context, fh *multipart.FileHeader) (*UploadFile, error) {
	if fh == nil {
		return nil, errs.BadRequest("未收到文件")
	}
	ext := strings.ToLower(filepath.Ext(fh.Filename))
	if !uploadExtRE.MatchString(ext) {
		return nil, errs.BadRequest("仅支持 jpg / png / webp / gif / avif 格式")
	}
	if fh.Size > uploadMaxSize {
		return nil, errs.BadRequest("图片不能超过 5MB")
	}
	if fh.Size == 0 {
		return nil, errs.BadRequest("文件内容为空")
	}

	src, err := fh.Open()
	if err != nil {
		return nil, errs.BadRequest("文件读取失败")
	}
	defer src.Close()
	buf, err := io.ReadAll(io.LimitReader(src, uploadMaxSize+1))
	if err != nil {
		return nil, errs.BadRequest("文件读取失败")
	}
	if !sniffImage(buf, ext) {
		return nil, errs.BadRequest("文件内容与图片格式不符")
	}

	name, err := newUploadUUID(ext)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(s.dir, 0o755); err != nil {
		return nil, err
	}
	if err := os.WriteFile(filepath.Join(s.dir, name), buf, 0o644); err != nil {
		return nil, err
	}
	return &UploadFile{Name: name, URL: "/api/uploads/" + name}, nil
}

// Open 打开图片文件（双层路径穿越防护），返回文件句柄与 Content-Type。
func (s *uploadService) Open(_ context.Context, name string) (*os.File, string, error) {
	safe := safeUploadName(name)
	if safe == "" {
		return nil, "", errs.NotFound("Not Found")
	}
	root, err := filepath.Abs(s.dir)
	if err != nil {
		return nil, "", errs.NotFound("Not Found")
	}
	target, err := filepath.Abs(filepath.Join(root, safe))
	if err != nil || (target != root && !strings.HasPrefix(target, root+string(filepath.Separator))) {
		return nil, "", errs.NotFound("Not Found")
	}
	f, err := os.Open(target)
	if err != nil {
		return nil, "", errs.NotFound("Not Found")
	}
	return f, uploadMimeMap[filepath.Ext(safe)], nil
}

// Delete 删除图片。
func (s *uploadService) Delete(_ context.Context, name string) error {
	safe := safeUploadName(name)
	if safe == "" {
		return errs.BadRequest("非法文件名")
	}
	root, _ := filepath.Abs(s.dir)
	target, err := filepath.Abs(filepath.Join(root, safe))
	if err != nil || (target != root && !strings.HasPrefix(target, root+string(filepath.Separator))) {
		return errs.BadRequest("非法文件路径")
	}
	if err := os.Remove(target); err != nil {
		if os.IsNotExist(err) {
			return errs.NotFound("文件不存在")
		}
		return err
	}
	return nil
}

// safeUploadName 第一层防护：UUID 命名白名单。
func safeUploadName(raw string) string {
	m := uploadNameRE.FindStringSubmatch(strings.ToLower(raw))
	if m == nil {
		return ""
	}
	return m[1] + "." + m[2]
}

// newUploadUUID 生成 UUID v4 文件名。
func newUploadUUID(ext string) (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40 // version 4
	b[8] = (b[8] & 0x3f) | 0x80 // variant 10
	u := fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
	return u + ext, nil
}

// sniffImage 魔数（文件头）校验。
func sniffImage(buf []byte, ext string) bool {
	switch ext {
	case ".jpg", ".jpeg":
		return len(buf) > 3 && buf[0] == 0xff && buf[1] == 0xd8 && buf[2] == 0xff
	case ".png":
		return len(buf) > 8 &&
			buf[0] == 0x89 && buf[1] == 0x50 && buf[2] == 0x4e && buf[3] == 0x47 &&
			buf[4] == 0x0d && buf[5] == 0x0a && buf[6] == 0x1a && buf[7] == 0x0a
	case ".gif":
		return len(buf) > 6 && string(buf[:3]) == "GIF"
	case ".webp":
		return len(buf) > 12 && string(buf[:4]) == "RIFF" && string(buf[8:12]) == "WEBP"
	case ".avif":
		// ISO-BMFF 容器：第 4-7 字节为 ftyp，brand 含 avif/avis/mif1
		if len(buf) <= 12 {
			return false
		}
		brand := string(buf[8:12])
		return string(buf[4:8]) == "ftyp" && regexp.MustCompile(`^(avif|avis|mif1)`).MatchString(brand)
	default:
		return false
	}
}
