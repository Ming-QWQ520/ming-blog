// Package crypto 提供「密码散列 / HMAC 签名对象 / 密钥管理」基础能力。
//
// 安全设计与原 Next.js 实现保持一致，保证旧数据迁移后行为不变：
//  1. 密码：scrypt(salt, N=16384, r=8, p=1, keyLen=64)，与 Node scryptSync 默认参数完全一致，
//     迁移后的旧密码哈希可直接校验，管理员无需重置密码。
//  2. 会话令牌：HMAC-SHA256 签名的 base64url JSON，携带 pv（密码版本号）——
//     密码修改后旧令牌立即全部失效，防止会话跨凭证轮换存活。
//  3. 签名密钥绝不内置：优先环境变量 AUTH_SECRET（≥24 字符），否则读取
//     <dataDir>/.auth-secret（不存在则生成，0600），杜绝离线伪造令牌。
package crypto

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/crypto/scrypt"
)

// scrypt 参数与 Node.js crypto.scryptSync 默认值一致（N=16384, r=8, p=1, 64 字节）。
const (
	scryptN = 16384
	scryptR = 8
	scryptP = 1
	scryptK = 64
)

// HashPassword 生成 "salt:hash" 格式的 scrypt 密码散列。
// 与 Node 端原实现完全一致：salt 为 16 字节随机数的 hex 字符串，
// scrypt 的 salt 输入是该 hex 字符串本身（32 字节 ASCII，不做解码）。
func HashPassword(password string) string {
	salt := RandomHex(16)
	key, _ := scrypt.Key([]byte(password), []byte(salt), scryptN, scryptR, scryptP, scryptK)
	return fmt.Sprintf("%s:%s", salt, hex.EncodeToString(key))
}

// VerifyPassword 校验密码（恒定时间比较，防时序侧信道）。
// 存储格式为 "salt:hash"，: 分隔符只出现一次。
// 注意：Node 端 scryptSync(password, saltHex, 64) 把 hex 字符串本身当 salt 字节，
// Go 端必须同样使用 hex 字符串的 ASCII 字节（而非解码后的 16 字节），迁移旧密码才可校验。
func VerifyPassword(password, stored string) bool {
	dot := -1
	for i := 0; i < len(stored); i++ {
		if stored[i] == ':' {
			dot = i
			break
		}
	}
	if dot <= 0 {
		return false
	}
	saltHex := stored[:dot]
	hashHex := stored[dot+1:]
	want, err := hex.DecodeString(hashHex)
	if err != nil || len(want) == 0 {
		return false
	}
	got, err := scrypt.Key([]byte(password), []byte(saltHex), scryptN, scryptR, scryptP, len(want))
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare(got, want) == 1
}

// PasswordVersion 密码版本号：passwordHash 的短摘要（12 位 hex）。
// 密码改 → pv 变 → 携带旧 pv 的令牌全部失效。
func PasswordVersion(passwordHash string) string {
	sum := sha256.Sum256([]byte("pv:" + passwordHash))
	return hex.EncodeToString(sum[:])[:12]
}

// RandomHex 生成 n 字节随机数的 hex 字符串（2n 长度）。
func RandomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// NewID 生成全局唯一实体 ID（"cm" + 22 位 hex，与原 Prisma cuid 长度风格一致）。
// 用户 / 文章 / 评论统一使用。
func NewID() string {
	return "cm" + RandomHex(11)
}

// ---------- HMAC 签名对象（会话令牌 / GitHub OAuth state / GitHub 会话） ----------

type signedPayload struct {
	Data json.RawMessage `json:"d"`
	Exp  int64           `json:"exp"`
}

// SignObject 签名任意 JSON 对象：返回 "body.sig"（base64url），ttl 后过期。
func SignObject(secret string, data any, ttl time.Duration) string {
	raw, err := json.Marshal(data)
	if err != nil {
		return ""
	}
	payload := signedPayload{Data: raw, Exp: time.Now().Add(ttl).UnixMilli()}
	body, _ := json.Marshal(payload)
	b64 := base64.RawURLEncoding.EncodeToString(body)
	return b64 + "." + signB64(secret, b64)
}

// VerifyObject 校验签名对象：过期 / 篡改返回 false。
func VerifyObject(secret, token string, out any) bool {
	var b64, sig string
	if n, _ := fmt.Sscanf(token, "%s", &b64); n != 1 {
		return false
	}
	idx := lastDot(token)
	if idx <= 0 {
		return false
	}
	b64, sig = token[:idx], token[idx+1:]
	if subtle.ConstantTimeCompare([]byte(sig), []byte(signB64(secret, b64))) != 1 {
		return false
	}
	body, err := base64.RawURLEncoding.DecodeString(b64)
	if err != nil {
		return false
	}
	var payload signedPayload
	if err := json.Unmarshal(body, &payload); err != nil {
		return false
	}
	if time.Now().UnixMilli() > payload.Exp {
		return false
	}
	return json.Unmarshal(payload.Data, out) == nil
}

func lastDot(s string) int {
	for i := len(s) - 1; i >= 0; i-- {
		if s[i] == '.' {
			return i
		}
	}
	return -1
}

func signB64(secret, b64 string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(b64))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// ---------- 签名密钥管理 ----------

// LoadOrCreateSecret 加载 HMAC 签名密钥：
//   - 优先环境变量（调用方负责读取 AUTH_SECRET）；
//   - 否则读取 <dir>/.auth-secret；不存在则生成并写入（0600）；
//   - 文件系统不可写时退化为进程内随机（重启后需重新登录，不降级为已知值）。
func LoadOrCreateSecret(envSecret, dir string) string {
	if len(envSecret) >= 24 {
		return envSecret
	}
	file := filepath.Join(dir, ".auth-secret")
	if v, err := os.ReadFile(file); err == nil {
		if s := string(v); len(s) >= 24 {
			return s
		}
	}
	generated := base64.RawURLEncoding.EncodeToString(randomBytes(32))
	if err := os.MkdirAll(dir, 0o755); err == nil {
		if err := os.WriteFile(file, []byte(generated+"\n"), 0o600); err == nil {
			return generated
		}
	}
	return generated
}

func randomBytes(n int) []byte {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return b
}
