/**
 * 关于页自定义标题区块的图标表（后台下拉选择 + 前台渲染共用）
 * 全站图标一律 lucide-react（黑白站点硬约束）；icon 字段存 lucide 组件名，未命中回退 PenLine
 */
import {
  BookOpen,
  Camera,
  Coffee,
  Code2,
  Compass,
  Heart,
  Lightbulb,
  Mail,
  MapPin,
  Music,
  PenLine,
  Sparkles,
  Star,
  type LucideIcon,
} from 'lucide-react'

export interface AboutSectionIcon {
  value: string
  label: string
  Icon: LucideIcon
}

export const ABOUT_SECTION_ICONS: AboutSectionIcon[] = [
  { value: 'pen', label: '笔', Icon: PenLine },
  { value: 'book', label: '书', Icon: BookOpen },
  { value: 'code', label: '代码', Icon: Code2 },
  { value: 'heart', label: '喜欢', Icon: Heart },
  { value: 'star', label: '亮点', Icon: Star },
  { value: 'sparkles', label: '兴趣', Icon: Sparkles },
  { value: 'coffee', label: '生活', Icon: Coffee },
  { value: 'music', label: '音乐', Icon: Music },
  { value: 'camera', label: '摄影', Icon: Camera },
  { value: 'mail', label: '联系方式', Icon: Mail },
  { value: 'map', label: '位置', Icon: MapPin },
  { value: 'compass', label: '方向', Icon: Compass },
  { value: 'bulb', label: '想法', Icon: Lightbulb },
]

/** 按 icon 字段取 lucide 组件；未命中回退 PenLine（与历史数据 / 手填 JSON 兼容） */
export function aboutSectionIcon(value: string): LucideIcon {
  return ABOUT_SECTION_ICONS.find((i) => i.value === value)?.Icon ?? PenLine
}
