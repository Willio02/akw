import { useState } from "react";
import { Link, useLocation } from "wouter";
import {
  Building2,
  ChevronDown,
  CircleHelp,
  FileText,
  History,
  LayoutDashboard,
  List,
  LockKeyhole,
  LogOut,
  Menu,
  Settings2,
  ShieldCheck,
  Users,
  Truck,
  Package,
  X,
} from "lucide-react";
import type { AccountView } from "@shared/akw";
import { FINANCE_KINDS, ROLE_LABELS, type RecordKind } from "@shared/akw";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { initials } from "./types";

const logo = "/manus-storage/async-images/ifArcNcizPhsSdoYiMnMPV/image-1.webp";

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  principalOnly?: boolean;
};
const navItems: NavItem[] = [
  { href: "/", label: "Tableau de bord", icon: LayoutDashboard },
  { href: "/affaires", label: "Affaires", icon: Building2 },
  { href: "/clients", label: "Clients", icon: Users },
  { href: "/fournisseurs", label: "Fournisseurs", icon: Truck },
  { href: "/articles", label: "Catalogue d’articles", icon: Package },
  { href: "/annulations", label: "Annulations", icon: History },
  { href: "/journaux/commande", label: "Journaux", icon: List },
  { href: "/equipe", label: "Équipe", icon: Users, principalOnly: true },
  { href: "/securite", label: "Sécurité", icon: LockKeyhole },
  { href: "/aide", label: "Aide", icon: CircleHelp },
];
const journalOptions: { key: RecordKind; label: string }[] = [
  { key: "cotation", label: "Cotations" },
  { key: "chiffrage", label: "Chiffrage" },
  { key: "commande", label: "Commandes" },
  { key: "livraison", label: "Livraisons" },
  { key: "factureClient", label: "Factures clients" },
  { key: "factureFournisseur", label: "Factures fournisseurs" },
  { key: "frais", label: "Frais" },
  { key: "paiement", label: "Paiements" },
  { key: "commission", label: "Commissions" },
];

export function Mark({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={cn("flex items-center gap-2.5", compact && "justify-center")}
    >
      <img
        src={logo}
        alt="AKW Gestion"
        className="h-9 w-9 rounded-xl object-cover shadow-sm"
      />
      <span
        className={cn(
          "font-display text-[15px] font-extrabold tracking-tight text-white",
          compact && "sr-only"
        )}
      >
        AKW <span className="text-[#70d5cc]">Gestion</span>
      </span>
    </div>
  );
}

function NavLinks({
  account,
  onNavigate,
}: {
  account: AccountView;
  onNavigate?: () => void;
}) {
  const [location] = useLocation();
  return (
    <nav className="space-y-1" aria-label="Navigation principale">
      {navItems
        .filter(item => !item.principalOnly || account.role === "principal")
        .map(item => {
          const Icon = item.icon;
          const active =
            item.href === "/"
              ? location === "/"
              : location === item.href || location.startsWith(item.href + "/");
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={cn("nav-link", active && "nav-link-active")}
            >
              <Icon size={17} strokeWidth={1.8} />
              <span>{item.label}</span>
              {item.href === "/journaux/commande" && (
                <ChevronDown className="ml-auto opacity-50" size={14} />
              )}
            </Link>
          );
        })}
    </nav>
  );
}

function JournalSubnav({
  account,
  onNavigate,
}: {
  account: AccountView;
  onNavigate?: () => void;
}) {
  const [location] = useLocation();
  const journalKinds = journalOptions.filter(
    item => account.role !== "operations" || !FINANCE_KINDS.includes(item.key)
  );
  return (
    <div className="journal-subnav">
      {journalKinds.map(item => (
        <Link
          href={`/journaux/${item.key}`}
          key={item.key}
          onClick={onNavigate}
          className={cn(
            location === `/journaux/${item.key}` && "journal-subnav-active"
          )}
        >
          {item.label}
        </Link>
      ))}
    </div>
  );
}

export function AppShell({
  account,
  children,
  onLogout,
}: {
  account: AccountView;
  children: React.ReactNode;
  onLogout: () => void;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [location] = useLocation();
  const [journalOpen, setJournalOpen] = useState(
    location.startsWith("/journaux")
  );
  const close = () => setMobileOpen(false);
  return (
    <div className="app-frame">
      <aside className="desktop-rail">
        <div className="rail-brand">
          <Mark />
        </div>
        <div className="rail-content">
          <NavLinks account={account} />
          <button
            className="journal-toggle"
            onClick={() => setJournalOpen(value => !value)}
          >
            <FileText size={16} />
            <span>Journaux métier</span>
            <ChevronDown
              size={14}
              className={cn(
                "ml-auto transition-transform",
                journalOpen && "rotate-180"
              )}
            />
          </button>
          {journalOpen && <JournalSubnav account={account} />}
        </div>
        <div className="rail-footer">
          <div className="rail-note">
            <ShieldCheck size={15} />
            <span>
              Données partagées
              <br />
              <b>Actualisées régulièrement</b>
            </span>
          </div>
          <UserChip account={account} />
        </div>
      </aside>
      {mobileOpen && <div className="mobile-overlay" onClick={close} />}
      <aside
        className={cn("mobile-drawer", mobileOpen && "mobile-drawer-open")}
      >
        <div className="drawer-head">
          <Mark />
          <Button
            variant="ghost"
            size="icon"
            className="text-white hover:bg-white/10"
            onClick={close}
          >
            <X size={18} />
          </Button>
        </div>
        <div className="drawer-body">
          <NavLinks account={account} onNavigate={close} />
          <button
            className="journal-toggle"
            onClick={() => setJournalOpen(value => !value)}
          >
            <FileText size={16} />
            <span>Journaux métier</span>
            <ChevronDown
              size={14}
              className={cn(
                "ml-auto transition-transform",
                journalOpen && "rotate-180"
              )}
            />
          </button>
          {journalOpen && (
            <JournalSubnav account={account} onNavigate={close} />
          )}
        </div>
        <div className="drawer-foot">
          <UserChip account={account} />
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="mobile-menu-button"
              onClick={() => setMobileOpen(true)}
              aria-label="Ouvrir le menu"
            >
              <Menu size={20} />
            </Button>
            <span className="topbar-kicker">AKW / espace de travail</span>
          </div>
          <div className="topbar-actions">
            <span className="topbar-status">
              <span className="status-dot" /> Session active
            </span>
            <UserMenu account={account} onLogout={onLogout} />
          </div>
        </header>
        <main className="workspace-main">{children}</main>
      </div>
    </div>
  );
}

function UserChip({ account }: { account: AccountView }) {
  return (
    <div className="user-chip">
      <span className="avatar-initials">{initials(account.name)}</span>
      <span className="min-w-0">
        <b className="block truncate text-sm text-white">{account.name}</b>
        <small className="block truncate text-[11px] text-white/55">
          {ROLE_LABELS[account.role]}
        </small>
      </span>
    </div>
  );
}
function UserMenu({
  account,
  onLogout,
}: {
  account: AccountView;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button className="profile-button" onClick={() => setOpen(v => !v)}>
        <span className="avatar-initials avatar-light">
          {initials(account.name)}
        </span>
        <span className="hidden text-left sm:block">
          <b>{account.name}</b>
          <small>{ROLE_LABELS[account.role]}</small>
        </span>
        <ChevronDown size={15} />
      </button>
      {open && (
        <>
          <button
            className="fixed inset-0 z-20 cursor-default"
            aria-label="Fermer le menu"
            onClick={() => setOpen(false)}
          />
          <div className="profile-menu">
            <Link href="/securite" onClick={() => setOpen(false)}>
              <Settings2 size={15} /> Sécurité
            </Link>
            <button onClick={onLogout}>
              <LogOut size={15} /> Se déconnecter
            </button>
          </div>
        </>
      )}
    </div>
  );
}
