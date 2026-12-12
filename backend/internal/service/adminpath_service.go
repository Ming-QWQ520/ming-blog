package service

import (
	"context"
	"regexp"
	"strings"

	"ming-blog/backend/internal/errs"
)

// 后台端点（管理入口路径）存储键与默认值；系统保留路径与校验规则与原实现一致。
const (
	AdminPathKey      = "admin_path"
	DefaultAdminPath  = "admin"
	reservedAdminPath = "api|article|posts|about|uploads|upload-md|admin-route|admin|_next|favicon.ico|robots.txt|sitemap.xml"
)

var adminPathRE = func() *regexp.Regexp {
	re, _ := regexp.Compile(`^[a-zA-Z0-9][a-zA-Z0-9_-]*$`)
	return re
}()

// AdminPath 读取当前后台端点（未配置回退默认值）。
func (s *settingService) AdminPath(ctx context.Context) string {
	v, err := s.GetOne(ctx, AdminPathKey)
	if err != nil || strings.TrimSpace(v) == "" {
		return DefaultAdminPath
	}
	return strings.TrimSpace(v)
}

// SaveAdminPath 校验并保存后台端点。
func (s *settingService) SaveAdminPath(ctx context.Context, path string) error {
	p := strings.TrimSpace(path)
	p = strings.Trim(p, "/")
	if p == "" {
		return errs.BadRequest("端点不能为空")
	}
	if strings.Contains(p, "/") {
		return errs.BadRequest("端点只能是单段路径，不能包含 /")
	}
	if !adminPathRE.MatchString(p) {
		return errs.BadRequest("只能使用字母、数字、中划线、下划线，且以字母或数字开头")
	}
	if len(p) > 64 {
		return errs.BadRequest("长度不能超过 64 个字符")
	}
	for _, r := range strings.Split(reservedAdminPath, "|") {
		if strings.EqualFold(p, r) {
			return errs.BadRequest("该路径为系统保留路径，请换一个")
		}
	}
	return s.repo.Upsert(ctx, AdminPathKey, p)
}
