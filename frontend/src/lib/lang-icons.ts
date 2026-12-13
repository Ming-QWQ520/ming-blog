/**
 * 技术栈内置编程语言/框架图标表（public/icons/lang/ 下的 Simple Icons 官方 SVG）
 * key → 中文名（后台下拉显示）；渲染经 CSS mask 单色化（黑白站点一致性）
 */
export interface LangIcon {
  key: string
  label: string
}

export const LANG_ICONS: LangIcon[] = [
  // ===== 编程语言 =====
  { key: 'c', label: 'C 语言' },
  { key: 'cpp', label: 'C++' },
  { key: 'csharp', label: 'C#' },
  { key: 'clojure', label: 'Clojure' },
  { key: 'css', label: 'CSS' },
  { key: 'dart', label: 'Dart' },
  { key: 'elixir', label: 'Elixir' },
  { key: 'erlang', label: 'Erlang' },
  { key: 'go', label: 'Go' },
  { key: 'haskell', label: 'Haskell' },
  { key: 'html', label: 'HTML' },
  { key: 'java', label: 'Java' },
  { key: 'javascript', label: 'JavaScript' },
  { key: 'typescript', label: 'TypeScript' },
  { key: 'julia', label: 'Julia' },
  { key: 'kotlin', label: 'Kotlin' },
  { key: 'lua', label: 'Lua' },
  { key: 'perl', label: 'Perl' },
  { key: 'php', label: 'PHP' },
  { key: 'python', label: 'Python' },
  { key: 'r', label: 'R 语言' },
  { key: 'ruby', label: 'Ruby' },
  { key: 'rust', label: 'Rust' },
  { key: 'scala', label: 'Scala' },
  { key: 'swift', label: 'Swift' },
  { key: 'shell', label: 'Shell / Bash' },
  { key: 'solidity', label: 'Solidity' },
  { key: 'zig', label: 'Zig' },
  // ===== 框架 / 运行时 / 工具 =====
  { key: 'react', label: 'React' },
  { key: 'vue', label: 'Vue' },
  { key: 'svelte', label: 'Svelte' },
  { key: 'angular', label: 'Angular' },
  { key: 'nextjs', label: 'Next.js' },
  { key: 'nuxt', label: 'Nuxt' },
  { key: 'nodejs', label: 'Node.js' },
  { key: 'deno', label: 'Deno' },
  { key: 'bun', label: 'Bun' },
  { key: 'express', label: 'Express' },
  { key: 'fastify', label: 'Fastify' },
  { key: 'django', label: 'Django' },
  { key: 'flask', label: 'Flask' },
  { key: 'fastapi', label: 'FastAPI' },
  { key: 'laravel', label: 'Laravel' },
  { key: 'spring', label: 'Spring' },
  { key: 'gin', label: 'Gin' },
  { key: 'flutter', label: 'Flutter' },
  { key: 'tailwind', label: 'Tailwind CSS' },
  { key: 'vite', label: 'Vite' },
  { key: 'webpack', label: 'Webpack' },
  { key: 'electron', label: 'Electron' },
  { key: 'redis', label: 'Redis' },
  { key: 'sqlite', label: 'SQLite' },
  { key: 'mysql', label: 'MySQL' },
  { key: 'postgresql', label: 'PostgreSQL' },
  { key: 'mongodb', label: 'MongoDB' },
  { key: 'nginx', label: 'Nginx' },
  { key: 'docker', label: 'Docker' },
  { key: 'kubernetes', label: 'Kubernetes' },
  { key: 'git', label: 'Git' },
  { key: 'github', label: 'GitHub' },
  { key: 'linux', label: 'Linux' },
  { key: 'prisma', label: 'Prisma' },
  { key: 'astro', label: 'Astro' },
  { key: 'vercel', label: 'Vercel' },
  { key: 'cloudflare', label: 'Cloudflare' },
  { key: 'supabase', label: 'Supabase' },
  { key: 'firebase', label: 'Firebase' },
  { key: 'graphql', label: 'GraphQL' },
  { key: 'wasm', label: 'WebAssembly' },
  { key: 'nestjs', label: 'NestJS' },
  { key: 'dotnet', label: '.NET' },
  { key: 'dotnetcore', label: '.NET Core' },
  { key: 'godot', label: 'Godot' },
  { key: 'unity', label: 'Unity' },
  { key: 'unreal', label: 'Unreal Engine' },
]

/** 技术栈名称 → 图标 key 的模糊匹配（用于旧数据自动补图标）：小写包含匹配 */
export function matchLangIcon(name: string): string | null {
  const n = name.trim().toLowerCase()
  if (!n) return null
  // 长名称优先（typescript 优先于 type）
  const sorted = [...LANG_ICONS].sort((a, b) => b.key.length - a.key.length)
  for (const lang of sorted) {
    if (n.includes(lang.key) || n.includes(lang.label.toLowerCase())) return lang.key
  }
  // 常见别名
  const aliases: Record<string, string> = {
    'js': 'javascript', 'ts': 'typescript', 'c++': 'cpp', 'c#': 'csharp',
    'golang': 'go', 'py': 'python', 'node': 'nodejs', 'next': 'nextjs',
    'vue.js': 'vue', 'react.js': 'react', 'tailwindcss': 'tailwind',
    'postgres': 'postgresql', 'k8s': 'kubernetes', 'dotnet': 'dotnet',
    'html5': 'html', 'shell': 'shell', 'bash': 'shell', '.net': 'dotnetcore',
  }
  for (const [alias, key] of Object.entries(aliases)) {
    if (n === alias || n.includes(alias)) {
      if (LANG_ICONS.some((l) => l.key === key)) return key
    }
  }
  return null
}

/** 内置语言图标 SVG 地址 */
export function langIconSrc(key: string): string {
  return `/icons/lang/${key}.svg`
}
