package service

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

// NextRevalidator ISR 刷新回调实现：文章变更后异步通知 Next 的 /webhooks/revalidate Webhook。
// 失败只记日志（ISR 页面下次定时重建兜底），绝不阻塞业务响应。
type NextRevalidator struct {
	baseURL string
	secret  string
	client  *http.Client
}

// NewNextRevalidator 构造。
func NewNextRevalidator(baseURL, secret string) *NextRevalidator {
	return &NextRevalidator{
		baseURL: strings.TrimRight(baseURL, "/"),
		secret:  secret,
		client:  &http.Client{Timeout: 5 * time.Second},
	}
}

// Revalidate 异步触发 Next ISR 刷新。
func (r *NextRevalidator) Revalidate(paths ...string) {
	if r.secret == "" || len(paths) == 0 {
		return
	}
	go func() {
		body, err := json.Marshal(map[string]any{"paths": paths, "secret": r.secret})
		if err != nil {
			return
		}
		req, err := http.NewRequest(http.MethodPost, r.baseURL+"/webhooks/revalidate", bytes.NewReader(body))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("x-revalidate-secret", r.secret)
		resp, err := r.client.Do(req)
		if err != nil {
			slog.Warn("ISR 刷新通知失败（Next 未启动？）", "err", err)
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			slog.Warn("ISR 刷新通知返回异常状态", "status", resp.StatusCode)
		} else {
			slog.Info("ISR 刷新完成", "paths", strings.Join(paths, ", "))
		}
	}()
}
