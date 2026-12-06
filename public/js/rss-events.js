const FEED_TYPES = new Set(['today', 'all', 'major']);

function escapeHtml(value) {
    const element = document.createElement('span');
    element.textContent = String(value ?? '');
    return element.innerHTML;
}

/** Escaped https:// URL, or '' for anything else (javascript:, http:, malformed). */
function safeHttpsUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' ? escapeHtml(url.href) : '';
    } catch {
        return '';
    }
}

function renderEvents(events) {
    const container = document.getElementById('events-container');
    if (!events.length) {
        container.innerHTML = '<div class="event-card"><p>No events found for this category.</p></div>';
        return;
    }

    container.innerHTML = events.map(event => {
        const safeHref = safeHttpsUrl(event.link);
        if (!safeHref) return '';
        return `<article class="event-card">
            <h2 class="event-title">${escapeHtml(event.title)}</h2>
            <p class="event-date">${escapeHtml(formatEventDate(event.date))}</p>
            <p class="event-description">${escapeHtml(event.description)}</p>
            <a href="${safeHref}" target="_blank" rel="noopener noreferrer" class="event-link">Learn more</a>
        </article>`;
    }).join('');
}

function formatEventDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value || '';
    return date.toLocaleDateString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    });
}

async function loadFeed(feedType) {
    if (!FEED_TYPES.has(feedType)) return;

    document.querySelectorAll('.feed-button').forEach(button => {
        const active = button.dataset.feed === feedType;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
    });

    const loading = document.getElementById('loading');
    const error = document.getElementById('error');
    loading.hidden = false;
    error.hidden = true;
    document.getElementById('events-container').replaceChildren();

    try {
        const response = await fetch(`${CALENDAR_CONFIG.API_URL}/api/rss/${feedType}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        const data = await response.json();
        renderEvents(Array.isArray(data.events) ? data.events : []);
        document.getElementById('last-updated').textContent = new Date().toLocaleString();
    } catch (requestError) {
        console.error('Error loading RSS feed:', requestError);
        error.textContent = 'Events are temporarily unavailable. Please try again later.';
        error.hidden = false;
    } finally {
        loading.hidden = true;
    }
}

document.querySelectorAll('.feed-button').forEach(button => {
    button.addEventListener('click', () => loadFeed(button.dataset.feed));
});

loadFeed('today');
