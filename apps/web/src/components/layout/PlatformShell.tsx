"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";

const DESKTOP_QUERY = "(min-width: 64rem) and (any-hover: hover)";

/**
 * Estructura de la plataforma: menú lateral fijo en escritorio (lg) y menú
 * desplegable sobre el contenido en pantallas angostas.
 */
export function PlatformShell({
  userRole,
  userEmail,
  children,
}: {
  userRole?: string;
  userEmail?: string;
  children: React.ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    menuButtonRef.current?.focus();
  }, []);

  // Con el menú abierto: Esc lo cierra, el fondo no hace scroll y, si la
  // ventana pasa a escritorio, se cierra para no dejar el scroll bloqueado.
  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMenu();
    };
    document.addEventListener("keydown", onKeyDown);

    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const desktop = typeof window.matchMedia === "function" ? window.matchMedia(DESKTOP_QUERY) : null;
    const onDesktop = (e: MediaQueryListEvent) => {
      if (e.matches) setMenuOpen(false);
    };
    desktop?.addEventListener("change", onDesktop);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previous;
      desktop?.removeEventListener("change", onDesktop);
    };
  }, [menuOpen, closeMenu]);

  return (
    <div className="flex min-h-dvh bg-brand-bg [--sidebar-width:4.25rem] print:block print:bg-white">
      <a
        href="#platform-content"
        className="sr-only pointer-events-none z-50 rounded-xl bg-white px-4 py-3 text-sm font-semibold text-brand-primary shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:outline-2 focus:outline-brand-primary print:hidden"
      >
        Saltar al contenido
      </a>
      <div className="print:hidden">
        <Sidebar
          id={menuId}
          userRole={userRole}
          open={menuOpen}
          onClose={closeMenu}
          onNavigate={() => setMenuOpen(false)}
        />
        {menuOpen && (
          <div
            data-testid="menu-backdrop"
            aria-hidden="true"
            onClick={closeMenu}
            className="fixed inset-0 z-30 bg-slate-950/50 backdrop-blur-xs sidebar-desktop:hidden"
          />
        )}
      </div>
      {/* min-w-0: sin él, el contenido ancho estira la columna y el móvil aleja el zoom de toda la página. */}
      <div className="relative flex min-h-dvh min-w-0 flex-1 flex-col sidebar-desktop:ml-[var(--sidebar-width)] print:ml-0 print:block print:min-h-0">
        <div className="sticky top-0 z-20 print:hidden">
          <Header
            userEmail={userEmail}
            userRole={userRole}
            menuId={menuId}
            menuOpen={menuOpen}
            onMenuClick={() => setMenuOpen(true)}
            menuButtonRef={menuButtonRef}
          />
        </div>
        <main id="platform-content" tabIndex={-1} className="w-full min-w-0 flex-1 p-4 outline-none sm:p-6 lg:p-8 xl:px-10 print:p-0 print:overflow-visible">
          {children}
        </main>
      </div>
    </div>
  );
}
