import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { apiFetchSafe } from "@/lib/api-client";
import type { SiteSettings } from "@/types";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// 站点标题/描述跟随后台「基础信息」设置；Go 后端不可用时回退默认值
const FALLBACK_META = {
  title: "MING·志 — 黑白之间，记录代码与生活",
  description: "一个极客的黑白自留地：写代码，也写日子。Next.js + Go 前后端分离的个人博客。",
};

export async function generateMetadata(): Promise<Metadata> {
  let title = FALLBACK_META.title;
  let description = FALLBACK_META.description;
  try {
    const map = await apiFetchSafe<SiteSettings>("/api/settings", {}, {});
    const name = (map.site_title || "").trim();
    const subtitle = (map.site_subtitle || "").trim();
    if (name) title = subtitle ? `${name} — ${subtitle}` : name;
    if (map.author_bio) description = map.author_bio;
  } catch {
    /* 构建期后端未就绪等情况：使用默认元信息 */
  }
  return {
    title,
    description,
    keywords: ["博客", "Next.js", "Go", "TypeScript", "黑白设计", "极客"],
    authors: [{ name: "ming" }],
    icons: {
      icon: "/logo.svg",
    },
    // RSS 自动发现：浏览器/订阅器可从页面 head 识别订阅源
    alternates: {
      types: { "application/rss+xml": "/rss.xml" },
    },
  };
}

// 首帧渲染前同步主题偏好（localStorage 三态 > 系统偏好），避免闪烁
const themeInit = `try{var p=localStorage.getItem('bw-theme');if(p!=='light'&&p!=='dark')p='system';var d=p==='dark'||(p==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.classList.toggle('light',!d)}catch(e){}`

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
        {children}
        <Toaster />
      </body>
    </html>
  );
}
