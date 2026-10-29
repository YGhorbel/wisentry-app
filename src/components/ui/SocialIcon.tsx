import type { IconType } from "react-icons";
import { FaDiscord, FaFacebookF, FaGithub, FaInstagram, FaLinkedinIn, FaReddit, FaTiktok, FaXTwitter, FaYoutube } from "react-icons/fa6";

/** Brand icons from react-icons (Font Awesome 6 brands): named imports, so only the icons listed here ship. Add new socials to this map. */
const ICONS = {
  discord: FaDiscord,
  facebook: FaFacebookF,
  github: FaGithub,
  instagram: FaInstagram,
  linkedin: FaLinkedinIn,
  reddit: FaReddit,
  tiktok: FaTiktok,
  x: FaXTwitter,
  youtube: FaYoutube,
} satisfies Record<string, IconType>;

export type SocialName = keyof typeof ICONS;

/** Decorative by default (pair it with visible text); pass `label` when the icon stands alone. */
export function SocialIcon({ name, size = 20, label, className }: { name: SocialName; size?: number; label?: string; className?: string }) {
  const Glyph = ICONS[name];
  return <Glyph size={size} className={className} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true, focusable: false })} />;
}
