/**
 * Favicons, added from script: Vite inlines imported images as data URLs,
 * which keeps the build a single file (it never inlines <link rel="icon">).
 */
import appleTouch from "../assets/apple-touch-icon.png";
import icon16 from "../assets/favicon-16.png";
import icon32 from "../assets/favicon-32.png";

export function installIcons(): void {
  const add = (rel: string, href: string, sizes?: string) => {
    const link = document.createElement("link");
    link.rel = rel;
    link.href = href;
    if (rel === "icon") link.type = "image/png";
    if (sizes) link.setAttribute("sizes", sizes);
    document.head.append(link);
  };
  add("icon", icon32, "32x32");
  add("icon", icon16, "16x16");
  add("apple-touch-icon", appleTouch);
}
