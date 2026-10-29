import type { IconType } from "react-icons";
import {
  FaDiscord, FaFacebook, FaGithub, FaGoogle, FaHackerNews, FaInstagram, FaLinkedin, FaPinterest, FaProductHunt,
  FaReddit, FaShopify, FaSlack, FaStripe, FaTelegram, FaThreads, FaTiktok, FaWhatsapp, FaXTwitter, FaYoutube,
} from "react-icons/fa6";
import { SiHubspot, SiNotion } from "react-icons/si";

/** Icons that pop into the hero grid: social channels where founders' audiences talk, plus apps around the business.
 *  Colours are the brands' own, lightened where the brand colour is too dark for the Night background. */
export const GRID_ICONS: { name: string; Icon: IconType; color: string }[] = [
  { name: "X", Icon: FaXTwitter, color: "#FFFFFF" },
  { name: "Reddit", Icon: FaReddit, color: "#FF6A33" },
  { name: "Facebook", Icon: FaFacebook, color: "#4C9BFF" },
  { name: "Instagram", Icon: FaInstagram, color: "#F0588A" },
  { name: "Slack", Icon: FaSlack, color: "#ECB22E" },
  { name: "Discord", Icon: FaDiscord, color: "#7B86FF" },
  { name: "WhatsApp", Icon: FaWhatsapp, color: "#3EE07A" },
  { name: "YouTube", Icon: FaYoutube, color: "#FF4E45" },
  { name: "TikTok", Icon: FaTiktok, color: "#FFFFFF" },
  { name: "LinkedIn", Icon: FaLinkedin, color: "#5AA2FF" },
  { name: "Telegram", Icon: FaTelegram, color: "#3CB5E8" },
  { name: "Threads", Icon: FaThreads, color: "#FFFFFF" },
  { name: "Hacker News", Icon: FaHackerNews, color: "#FF8A3D" },
  { name: "Product Hunt", Icon: FaProductHunt, color: "#FF7A59" },
  { name: "GitHub", Icon: FaGithub, color: "#E6EDF3" },
  { name: "Pinterest", Icon: FaPinterest, color: "#F2495A" },
  { name: "Notion", Icon: SiNotion, color: "#FFFFFF" },
  { name: "HubSpot", Icon: SiHubspot, color: "#FF7A59" },
  { name: "Shopify", Icon: FaShopify, color: "#95BF47" },
  { name: "Stripe", Icon: FaStripe, color: "#8F88FF" },
  { name: "Google", Icon: FaGoogle, color: "#8AB4F8" },
];
