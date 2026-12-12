/**
 * 编程语言 / 框架 / 工具图标库（关于页技术栈 + 后台编辑器共用）
 * - 资产：public/icons/lang/*.svg —— devicon 官方彩色原版（graphql 取自 simple-icons 补品牌色）
 * - 前台展示为彩色 <img>（技术栈图标按行业惯例彩色显示，不跟随黑白主题）
 * - matchLangIcon(name)：按条目名称模糊匹配（大小写 / 空格 / 点号 / # 与 ++ 均归一），
 *   未命中返回 null（前台回退序号占位，保持原有行为）
 */

/** 图标资产路径表（key 为归一化名称） */
const LANG_ICON_ASSETS: Record<string, string> = {
  javascript: '/icons/lang/javascript.svg',
  js: '/icons/lang/javascript.svg',
  typescript: '/icons/lang/typescript.svg',
  ts: '/icons/lang/typescript.svg',
  python: '/icons/lang/python.svg',
  py: '/icons/lang/python.svg',
  go: '/icons/lang/go.svg',
  golang: '/icons/lang/go.svg',
  rust: '/icons/lang/rust.svg',
  rs: '/icons/lang/rust.svg',
  c: '/icons/lang/c.svg',
  cpp: '/icons/lang/cpp.svg',
  cplusplus: '/icons/lang/cpp.svg',
  'c++': '/icons/lang/cpp.svg',
  csharp: '/icons/lang/csharp.svg',
  'c#': '/icons/lang/csharp.svg',
  cs: '/icons/lang/csharp.svg',
  java: '/icons/lang/java.svg',
  kotlin: '/icons/lang/kotlin.svg',
  kt: '/icons/lang/kotlin.svg',
  swift: '/icons/lang/swift.svg',
  'objective-c': '/icons/lang/c.svg',
  php: '/icons/lang/php.svg',
  ruby: '/icons/lang/ruby.svg',
  rb: '/icons/lang/ruby.svg',
  html: '/icons/lang/html5.svg',
  html5: '/icons/lang/html5.svg',
  css: '/icons/lang/css3.svg',
  css3: '/icons/lang/css3.svg',
  tailwind: '/icons/lang/tailwindcss.svg',
  tailwindcss: '/icons/lang/tailwindcss.svg',
  vue: '/icons/lang/vue.svg',
  vuejs: '/icons/lang/vue.svg',
  'vue-js': '/icons/lang/vue.svg',
  react: '/icons/lang/react.svg',
  nextjs: '/icons/lang/nextjs.svg',
  'next-js': '/icons/lang/nextjs.svg',
  node: '/icons/lang/nodejs.svg',
  nodejs: '/icons/lang/nodejs.svg',
  deno: '/icons/lang/deno.svg',
  svelte: '/icons/lang/svelte.svg',
  dart: '/icons/lang/dart.svg',
  flutter: '/icons/lang/flutter.svg',
  lua: '/icons/lang/lua.svg',
  r: '/icons/lang/r.svg',
  matlab: '/icons/lang/matlab.svg',
  bash: '/icons/lang/bash.svg',
  shell: '/icons/lang/bash.svg',
  zsh: '/icons/lang/bash.svg',
  perl: '/icons/lang/perl.svg',
  haskell: '/icons/lang/haskell.svg',
  scala: '/icons/lang/scala.svg',
  elixir: '/icons/lang/elixir.svg',
  mysql: '/icons/lang/mysql.svg',
  postgresql: '/icons/lang/postgresql.svg',
  postgres: '/icons/lang/postgresql.svg',
  sqlite: '/icons/lang/sqlite.svg',
  mongodb: '/icons/lang/mongodb.svg',
  mongo: '/icons/lang/mongodb.svg',
  redis: '/icons/lang/redis.svg',
  docker: '/icons/lang/docker.svg',
  git: '/icons/lang/git.svg',
  github: '/icons/lang/git.svg',
  linux: '/icons/lang/linux.svg',
  nginx: '/icons/lang/nginx.svg',
  vite: '/icons/lang/vite.svg',
  webpack: '/icons/lang/webpack.svg',
  express: '/icons/lang/express.svg',
  nestjs: '/icons/lang/nest.svg',
  nest: '/icons/lang/nest.svg',
  nuxt: '/icons/lang/nuxt.svg',
  nuxtjs: '/icons/lang/nuxt.svg',
  spring: '/icons/lang/spring.svg',
  springboot: '/icons/lang/spring.svg',
  graphql: '/icons/lang/graphql.svg',
  electron: '/icons/lang/electron.svg',
  figma: '/icons/lang/figma.svg',
}

/** 名称归一：小写 → 去空白与常见分隔符 → 统一 .net 后缀写法 */
function normalize(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/^jquery$/, 'javascript')
    .replace(/\.(js|ts)$/, '')
}

/** 中文名 → 图标 key（关于页技术栈可填中文） */
const ZH_ALIASES: Record<string, string> = {
  前端: 'javascript',
  后端: 'go',
  语雀: 'figma',
}

/** 按技术名称匹配内置语言图标；未命中返回 null */
export function matchLangIcon(name: string): string | null {
  const key = normalize(name)
  if (!key) return null
  if (LANG_ICON_ASSETS[key]) return LANG_ICON_ASSETS[key]
  const zh = ZH_ALIASES[name.trim()]
  if (zh) return LANG_ICON_ASSETS[zh] ?? null
  // 模糊兜底：名称包含某技术关键字（如 "Next.js 博客框架" / "Python3"）
  if (/\bnext\b|nextjs|next-js/.test(key)) return LANG_ICON_ASSETS.nextjs
  if (/typescript|(\bts\b)/.test(key)) return LANG_ICON_ASSETS.typescript
  if (/javascript|(\bjs\b)|jquery/.test(key)) return LANG_ICON_ASSETS.javascript
  if (/python|(\bpy\b)/.test(key)) return LANG_ICON_ASSETS.python
  if (/golang|\bgo\b/.test(key)) return LANG_ICON_ASSETS.go
  if (/rust/.test(key)) return LANG_ICON_ASSETS.rust
  if (/html/.test(key)) return LANG_ICON_ASSETS.html5
  if (/css|tailwind/.test(key)) return LANG_ICON_ASSETS.tailwindcss
  if (/vue/.test(key)) return LANG_ICON_ASSETS.vue
  if (/react/.test(key)) return LANG_ICON_ASSETS.react
  if (/node/.test(key)) return LANG_ICON_ASSETS.nodejs
  if (/flutter/.test(key)) return LANG_ICON_ASSETS.flutter
  if (/dart/.test(key)) return LANG_ICON_ASSETS.dart
  if (/docker/.test(key)) return LANG_ICON_ASSETS.docker
  if (/mysql/.test(key)) return LANG_ICON_ASSETS.mysql
  if (/postgres/.test(key)) return LANG_ICON_ASSETS.postgresql
  if (/mongo/.test(key)) return LANG_ICON_ASSETS.mongodb
  if (/redis/.test(key)) return LANG_ICON_ASSETS.redis
  if (/sqlite/.test(key)) return LANG_ICON_ASSETS.sqlite
  if (/graphql/.test(key)) return LANG_ICON_ASSETS.graphql
  if (/nginx/.test(key)) return LANG_ICON_ASSETS.nginx
  if (/linux/.test(key)) return LANG_ICON_ASSETS.linux
  if (/\bgit\b/.test(key)) return LANG_ICON_ASSETS.git
  if (/kotlin/.test(key)) return LANG_ICON_ASSETS.kotlin
  if (/swift/.test(key)) return LANG_ICON_ASSETS.swift
  if (/java\b/.test(key)) return LANG_ICON_ASSETS.java
  return null
}

/** 后台「技术栈」快捷预设：点击新增一条名称 + 内置语言图标的条目 */
export const LANG_PRESETS: { name: string; desc: string }[] = [
  { name: 'JavaScript', desc: '' },
  { name: 'TypeScript', desc: '' },
  { name: 'Python', desc: '' },
  { name: 'Go', desc: '' },
  { name: 'Rust', desc: '' },
  { name: 'Java', desc: '' },
  { name: 'C++', desc: '' },
  { name: 'C#', desc: '' },
  { name: 'Kotlin', desc: '' },
  { name: 'Swift', desc: '' },
  { name: 'PHP', desc: '' },
  { name: 'Ruby', desc: '' },
  { name: 'HTML5', desc: '' },
  { name: 'CSS3', desc: '' },
  { name: 'Tailwind CSS', desc: '' },
  { name: 'Vue', desc: '' },
  { name: 'React', desc: '' },
  { name: 'Next.js', desc: '' },
  { name: 'Node.js', desc: '' },
  { name: 'Deno', desc: '' },
  { name: 'Svelte', desc: '' },
  { name: 'Dart', desc: '' },
  { name: 'Flutter', desc: '' },
  { name: 'Lua', desc: '' },
  { name: 'Bash', desc: '' },
  { name: 'SQL / SQLite', desc: '' },
  { name: 'MySQL', desc: '' },
  { name: 'PostgreSQL', desc: '' },
  { name: 'MongoDB', desc: '' },
  { name: 'Redis', desc: '' },
  { name: 'Docker', desc: '' },
  { name: 'Git', desc: '' },
  { name: 'Linux', desc: '' },
  { name: 'Nginx', desc: '' },
  { name: 'Vite', desc: '' },
  { name: 'Express', desc: '' },
  { name: 'Spring', desc: '' },
  { name: 'GraphQL', desc: '' },
  { name: 'Electron', desc: '' },
]
