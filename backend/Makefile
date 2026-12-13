# Ming·志 Go 后端常用命令
.PHONY: run build migrate tidy vet fmt

run:      ## 本地启动（数据目录 ./data）
	go run ./cmd/server

build:    ## 编译服务端与迁移工具
	CGO_ENABLED=0 go build -trimpath -o mingd ./cmd/server
	CGO_ENABLED=0 go build -trimpath -o ming-migrate ./cmd/migrate

migrate:  ## 旧 Prisma 库 → 新架构（-src 旧库路径）
	go run ./cmd/migrate -src $(SRC) -db ./data/ming.db -data ./data

tidy:     ## 依赖整理
	go mod tidy

vet:      ## 静态检查
	go vet ./... && gofmt -l .
