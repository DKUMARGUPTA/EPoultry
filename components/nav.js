'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  IcHome, IcEgg, IcCamera, IcShield, IcCalc, IcDoc, IcShed, IcGear, IcMenu, IcClose, IcBird,
  IcMicro, IcUsers, IcCrown, IcTag, IcLogout, IcHealth, IcCloud, IcBox,
} from './icons';

const BASE_ITEMS = [
  { href: '/', label: 'Dashboard', Icon: IcHome },
  { href: '/flocks', label: 'Flocks', Icon: IcEgg },
  { href: '/analyzer', label: 'Analyzer', Icon: IcCamera, center: true },
  { href: '/scan-fecal', label: 'Poop Scan', Icon: IcHealth },
  { href: '/vaccines', label: 'Vaccines', Icon: IcShield },
  { href: '/fcr', label: 'FCR & Cost', Icon: IcCalc },
  { href: '/weather', label: 'Weather', Icon: IcCloud },
  { href: '/scan-audio', label: 'Audio Scan', Icon: IcMicro },
  { href: '/eggs', label: 'Eggs', Icon: IcEgg },
  { href: '/inventory', label: 'Inventory', Icon: IcBox },
  { href: '/parties', label: 'Parties', Icon: IcUsers },
  { href: '/invoices', label: 'Invoices', Icon: IcDoc },
  { href: '/books', label: 'Books', Icon: IcCalc },
  { href: '/reports', label: 'Reports', Icon: IcDoc },
  { href: '/sheds', label: 'Sheds', Icon: IcShed },
  { href: '/team', label: 'Team', Icon: IcUsers, admin: true },
  { href: '/admin', label: 'Admin', Icon: IcCrown, superAdmin: true },
  { href: '/pricing', label: 'Plans', Icon: IcTag },
  { href: '/settings', label: 'Settings', Icon: IcGear },
];

const AUTH_PAGES = ['/login', '/register'];
const PUBLIC_PAGES = ['/', '/pricing', '/reset']; // /reset is public — it is the password-recovery path (never gate it)
const ROLE_LABEL = { SUPER_ADMIN: 'Super Admin', FARM_ADMIN: 'Farm Admin', FARMER: 'Farmer' };
const PLAN_LABEL = { FREE: 'Free plan', PRO: 'Pro plan', ENTERPRISE: 'Enterprise' };
const SHORT_LABEL = { '/scan-fecal': 'Poop', '/scan-audio': 'Audio', '/eggs': 'Eggs', '/inventory': 'Stock', '/dashboard': 'Home' };

function isActive(pathname, href) {
  return href === '/' ? pathname === '/' : pathname.startsWith(href);
}

export default function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [me, setMe] = useState(null);

  useEffect(() => {
    let live = true;
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live) setMe(d?.user || null); })
      .catch(() => {});
    return () => { live = false; };
  }, [pathname]);

  // Client-side guard for protected pages only (middleware is the first line;
  // this catches in-app navigations after the session dies mid-use).
  useEffect(() => {
    if (AUTH_PAGES.includes(pathname) || PUBLIC_PAGES.includes(pathname)) return;
    if (me === null) {
      fetch('/api/auth/me').then((r) => { if (r.status === 401) router.replace('/login?next=' + encodeURIComponent(pathname)); }).catch(() => {});
    }
  }, [me, pathname, router]);

  const isPublic = AUTH_PAGES.includes(pathname) || PUBLIC_PAGES.includes(pathname);

  if (AUTH_PAGES.includes(pathname) || (isPublic && me === null)) {
    return (
      <header className="appbar">
        <span className="brand" style={{ color: '#fff' }}><IcBird /> EPoultry <span className="tag">AI Poultry Farm Platform</span></span>
        {PUBLIC_PAGES.includes(pathname) && (
          <>
            <div className="spacer" />
            <Link href="/login" className="hbadge lpnav" style={{ textDecoration: 'none', color: '#fff' }}>SIGN IN</Link>
            <Link href="/register" className="hbadge lpnav" style={{ textDecoration: 'none', color: '#1a73e8', background: '#fff' }}>GET STARTED FREE</Link>
          </>
        )}
      </header>
    );
  }

  const items = BASE_ITEMS.filter((i) => {
    if (i.superAdmin) return me?.role === 'SUPER_ADMIN';
    if (i.admin) return me?.role === 'SUPER_ADMIN' || me?.role === 'FARM_ADMIN';
    return true;
  });

  const bottomItems = [items.find((i) => i.href === '/'), items.find((i) => i.href === '/flocks'), items.find((i) => i.href === '/analyzer'), items.find((i) => i.href === '/scan-fecal')].filter(Boolean);
  const moreItems = items.filter((i) => !i.center && !bottomItems.includes(i));

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.replace('/login');
    router.refresh();
  }

  return (
    <>
      <header className="appbar">
        <button className="iconbtn hamb" aria-label="Menu" onClick={() => setOpen(true)}><IcMenu /></button>
        <Link href="/" className="brand" style={{ color: '#fff', textDecoration: 'none' }}>
          <IcBird />
          EPoultry <span className="tag">AI Poultry Farm Platform</span>
        </Link>
        <div className="spacer" />
        {me ? (
          <>
            <span className="hbadge">{me.farm?.name ? `${me.farm.name} · ` : ''}{PLAN_LABEL[me.plan] || me.plan}</span>
            <button
              className="iconbtn"
              aria-label="Account menu"
              onClick={() => setOpen(true)}
              style={{ width: 34, height: 34, borderRadius: '50%', background: 'rgba(255,255,255,.2)', color: '#fff', fontWeight: 800, fontSize: 13, alignItems: 'center', justifyContent: 'center', display: 'inline-flex' }}
            >
              {me.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}
            </button>
          </>
        ) : (
          <Link href="/login" className="hbadge" style={{ textDecoration: 'none', color: '#fff' }}>SIGN IN</Link>
        )}
      </header>

      <nav className="rail">
        {items.map(({ href, label, Icon }) => (
          <Link key={href} href={href} className={isActive(pathname, href) ? 'active' : ''}>
            <Icon />{label}
          </Link>
        ))}
      </nav>

      <div className={`drawer-overlay ${open ? 'shown' : ''}`} onClick={() => setOpen(false)}>
        <div className="drawer" onClick={(e) => e.stopPropagation()}>
          <div className="dr-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            Menu
            <button className="iconbtn" style={{ color: '#5f6368' }} aria-label="Close menu" onClick={() => setOpen(false)}><IcClose /></button>
          </div>
          {me && (
            <div style={{ padding: '6px 14px 12px', borderBottom: '1px solid var(--border)', marginBottom: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{me.name}</div>
              <div className="muted" style={{ fontSize: 11 }}>{me.email} · {ROLE_LABEL[me.role]}</div>
              <div style={{ marginTop: 6 }}>
                <span className={`chip ${me.plan === 'FREE' ? 'grey' : me.plan === 'PRO' ? 'blue' : 'purple'}`}>{PLAN_LABEL[me.plan] || me.plan}{me.farm?.name ? ` · ${me.farm.name}` : ''}</span>
              </div>
            </div>
          )}
          {items.map(({ href, label, Icon }) => (
            <Link key={'all-' + href} href={href} className={isActive(pathname, href) ? 'active' : ''} onClick={() => setOpen(false)}>
              <Icon />{label}
            </Link>
          ))}
          {me ? (
            <button
              onClick={logout}
              style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '13px 14px', borderRadius: 10, background: 'none', border: 'none', width: '100%', color: '#d93025', fontSize: 14, fontWeight: 600, cursor: 'pointer', marginTop: 6 }}
            >
              <IcLogout />Sign out
            </button>
          ) : (
            <Link href="/login" className="active" onClick={() => setOpen(false)}><IcLogout />Sign in</Link>
          )}
        </div>
      </div>

      <nav className="bottomnav">
        {bottomItems.map(({ href, label, Icon, center }) => (
          <Link key={href} href={href} className={isActive(pathname, href) ? 'active' : ''}>
            <span className={center ? 'center-ic' : ''}><Icon /></span>
            {center ? 'Scan' : SHORT_LABEL[href] || label}
          </Link>
        ))}
        <button onClick={() => setOpen(true)} className={moreItems.some((i) => isActive(pathname, i.href)) ? 'active' : ''}>
          <IcMenu />More
        </button>
      </nav>
    </>
  );
}
