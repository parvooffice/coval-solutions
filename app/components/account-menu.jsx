import { useEffect, useRef, useState } from "react";
import Icon from "./dashboard-icon";
import { Avatar } from "./ui";
import { requestSignIn } from "../lib/guest";

// The top-right avatar: everything about "you" lives here, including Sign out.
export default function AccountMenu({ name, email, avatar, initials, color, theme, signedIn, onThemeToggle, onProfile, onSettings, onDownloads }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.querySelector('[role="menuitem"]')?.focus();
    const closeOutside = (event) => { if (!wrapRef.current?.contains(event.target)) setOpen(false); };
    window.addEventListener("pointerdown", closeOutside);
    return () => window.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function onKeyDown(event) {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if (event.key === "Tab") { setOpen(false); return; }
    const items = [...menuRef.current.querySelectorAll('[role="menuitem"]')];
    const index = items.indexOf(document.activeElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[(next + items.length) % items.length].focus();
  }

  const run = (action) => () => { setOpen(false); action(); };

  async function signOut() {
    await window.covalSupabase?.auth.signOut();
    window.location.replace("/");
  }

  return <div className="account-menu-wrap" ref={wrapRef} onKeyDown={onKeyDown}>
    <button ref={buttonRef} type="button" className="topbar-avatar" aria-label={`Account menu for ${name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      <Avatar initials={initials} name={name} color={color} size="xs" src={avatar} />
    </button>
    {open && <div className="account-menu" role="menu" aria-label="Account" ref={menuRef}>
      <div className="account-menu-identity">
        <Avatar initials={initials} name={name} color={color} size="sm" src={avatar} />
        <span><strong>{name}</strong><small>{email || (signedIn ? "Signed in" : "Guest preview")}</small></span>
      </div>
      {onProfile && <button type="button" role="menuitem" onClick={run(onProfile)}><Icon name="users" size={16} /> My profile</button>}
      <button type="button" role="menuitem" onClick={run(onSettings)}><Icon name="settings" size={16} /> Settings</button>
      <button type="button" role="menuitem" onClick={onThemeToggle}><Icon name={theme === "dark" ? "sun" : "moon"} size={16} /> Theme <small>{theme === "dark" ? "Dark" : "Light"}</small></button>
      <button type="button" role="menuitem" onClick={run(onDownloads)}><Icon name="arrowDown" size={16} /> Downloads and docs</button>
      <hr />
      {signedIn
        ? <button type="button" role="menuitem" className="account-menu-signout" onClick={signOut}><Icon name="arrowRight" size={16} /> Sign out</button>
        : <button type="button" role="menuitem" onClick={run(() => requestSignIn())}><Icon name="arrowRight" size={16} /> Sign in</button>}
    </div>}
  </div>;
}
