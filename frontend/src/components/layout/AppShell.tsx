import type { ReactNode } from 'react';
import { MotionConfig } from 'framer-motion';
import { Footer } from './Footer';
import { Header } from './Header';
import { PageContainer } from './PageContainer';

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <div className="app-shell">
        <a href="#main-content" className="skip-link">Skip to main content</a>
        <Header />
        <main id="main-content" tabIndex={-1} className="flex-1">
          <PageContainer className="app-shell__content">{children}</PageContainer>
        </main>
        <Footer />
      </div>
    </MotionConfig>
  );
}
