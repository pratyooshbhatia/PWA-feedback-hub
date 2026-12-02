(() => {
  'use strict';

  // 1. Live HTML Dashboard Snapshot Switcher
  const snapButtons = Array.from(document.querySelectorAll('[data-snap-target]'));
  const snapPanes = Array.from(document.querySelectorAll('[data-snap-pane]'));
  const chromeUrl = document.getElementById('snapshot-chrome-url');
  const chromeCaption = document.getElementById('snapshot-chrome-caption');

  function activateSnapshot(targetId) {
    snapButtons.forEach((btn) => {
      const active = btn.getAttribute('data-snap-target') === targetId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    snapPanes.forEach((pane) => {
      const active = pane.getAttribute('data-snap-pane') === targetId;
      pane.classList.toggle('active', active);
      if (active) {
        if (chromeUrl) chromeUrl.textContent = pane.getAttribute('data-url') || '';
        if (chromeCaption) chromeCaption.textContent = pane.getAttribute('data-caption') || '';
      }
    });
  }

  snapButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-snap-target');
      if (targetId) activateSnapshot(targetId);
    });
  });

  // Also allow clicking sidebar links inside any snapshot to jump between snapshots
  document.querySelectorAll('[data-snap-jump]').forEach((el) => {
    el.addEventListener('click', () => {
      const targetId = el.getAttribute('data-snap-jump');
      if (targetId) activateSnapshot(targetId);
    });
  });

  // 2. Copy-to-Clipboard on Code Blocks
  document.querySelectorAll('[data-copy-code]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const block = btn.closest('.code-block');
      const codeEl = block ? block.querySelector('pre code') : null;
      if (!codeEl) return;
      try {
        await navigator.clipboard.writeText(codeEl.textContent || '');
        const original = btn.textContent;
        btn.textContent = 'Copied';
        window.setTimeout(() => {
          btn.textContent = original || 'Copy';
        }, 1400);
      } catch {
        btn.textContent = 'Select & copy';
      }
    });
  });

  // 3. Troubleshooting Guide: Search + Category Filter + Accordion
  const troubleItems = Array.from(document.querySelectorAll('.trouble-item'));
  const searchInput = document.getElementById('trouble-search');
  const filterButtons = Array.from(document.querySelectorAll('[data-trouble-cat]'));
  const emptyBox = document.getElementById('trouble-empty');
  const countLabel = document.getElementById('trouble-count');
  let activeCategory = 'all';

  function filterTroubleshoot() {
    const query = (searchInput && 'value' in searchInput ? searchInput.value : '').trim().toLowerCase();
    let visible = 0;

    troubleItems.forEach((item) => {
      const cat = item.getAttribute('data-category') || '';
      const haystack = (item.textContent || '').toLowerCase();
      const catMatch = activeCategory === 'all' || cat === activeCategory;
      const textMatch = !query || haystack.includes(query);
      const show = catMatch && textMatch;
      item.hidden = !show;
      if (show) visible += 1;
    });

    if (emptyBox) emptyBox.hidden = visible > 0;
    if (countLabel) {
      countLabel.textContent = `${visible} of ${troubleItems.length} runbook entries`;
    }
  }

  filterButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      activeCategory = btn.getAttribute('data-trouble-cat') || 'all';
      filterButtons.forEach((b) => b.classList.toggle('active', b === btn));
      filterTroubleshoot();
    });
  });

  if (searchInput) {
    searchInput.addEventListener('input', filterTroubleshoot);
  }

  troubleItems.forEach((item) => {
    const trigger = item.querySelector('.trouble-trigger');
    if (!trigger) return;
    trigger.addEventListener('click', () => {
      const isOpen = item.classList.toggle('open');
      trigger.setAttribute('aria-expanded', String(isOpen));
    });
  });

  filterTroubleshoot();

  // 4. Interactive Anti-Slop & Greeting Tester (pure client-side demonstration matching shared/domain.ts)
  const sandboxInput = document.getElementById('sandbox-intro');
  const sandboxResult = document.getElementById('sandbox-result');
  const BANNED_PHRASES = [
    'hope this email finds you well',
    'game-changer',
    'revolutionary',
    'seamless',
    'leverage',
    'synergy',
    'push notification',
    'app store listing',
    'guaranteed revenue',
    'skyrocket',
  ];

  function evaluateSandbox() {
    if (!sandboxInput || !sandboxResult || !('value' in sandboxInput)) return;
    const text = String(sandboxInput.value || '').trim();
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    const lower = text.toLowerCase();
    const hits = BANNED_PHRASES.filter((p) => lower.includes(p));
    const issues = [];
    if (words < 15) issues.push(`Too short (${words} words; target 30–60 words).`);
    if (words > 65) issues.push(`Too long (${words} words; keep concise under 65 words).`);
    if (hits.length > 0) issues.push(`Blocked phrases detected: ${hits.join(', ')}.`);
    if (text.includes('!')) issues.push('Avoid exclamation-mark hype in 1-to-1 founder outreach.');

    if (issues.length === 0) {
      sandboxResult.innerHTML = `<span class="st-ok">PASS</span> · ${words} words · Zero banned phrases · Safe for human approval.`;
    } else {
      sandboxResult.innerHTML = `<span class="st-err">HOLD</span> · ${issues.join(' ')}`;
    }
  }

  if (sandboxInput) {
    sandboxInput.addEventListener('input', evaluateSandbox);
    evaluateSandbox();
  }

  // 5. Scroll Spy for Left TOC & Top Nav
  const sections = Array.from(document.querySelectorAll('section[id]'));
  const tocLinks = Array.from(document.querySelectorAll('.toc-list a'));
  if ('IntersectionObserver' in window && sections.length && tocLinks.length) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const id = entry.target.getAttribute('id');
          tocLinks.forEach((link) => {
            link.classList.toggle('active', link.getAttribute('href') === `#${id}`);
          });
        });
      },
      { rootMargin: '-20% 0px -70% 0px', threshold: 0 }
    );
    sections.forEach((sec) => observer.observe(sec));
  }
})();
