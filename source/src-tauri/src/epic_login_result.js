(() => {
    if (location.origin !== 'https://www.epicgames.com' || !location.pathname.startsWith('/id/')) return;
    let response;
    try {
        response = JSON.parse(document.body.innerText);
    } catch {
        return;
    }
    if (response?.errorCode === 'errors.com.epicgames.common.throttled') {
        if (window.__unrealManagerThrottleReported) return;
        window.__unrealManagerThrottleReported = true;
        location.replace(__CALLBACK__ + '?error=throttled');
        return;
    }
    if (!__ALLOW_CODE__ || location.pathname !== '/id/api/redirect') return;
    if (new URLSearchParams(location.search).get('clientId') !== '34a02cf8f4414e29b15921876da36f9a') return;
    const code = response?.authorizationCode;
    // A response without a code can occur before sign-in has completed.
    // Leave Epic's page open so the user can see it or restart the request.
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{16,512}$/.test(code)) return;
    document.body.textContent = 'Завершаем вход в Unreal Manager…';
    location.replace(__CALLBACK__ + '?code=' + encodeURIComponent(code));
})();
