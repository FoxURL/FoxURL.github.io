(function () {
    const generalCooldownMs = 1000;
    const storagePrefix = 'foxurl.rate-limit.';
    const rateLimitedPath = '/sorry/RateLimited.html';
    const reason = 'Too many requests. Please wait before trying again.';

    function getLastAttempt(key) {
        const storedValue = window.localStorage.getItem(storagePrefix + key);
        if (storedValue === null) return 0;

        const timestamp = Number(storedValue);
        if (!Number.isFinite(timestamp) || timestamp <= 0) {
            throw new Error('The sign-in rate limit data is invalid. Please enable browser storage and try again.');
        }
        return timestamp;
    }

    function redirectToRateLimit(waitMs) {
        const params = new URLSearchParams({
            t: String(Math.max(1, Math.ceil(waitMs / 1000))),
            red: window.location.pathname + window.location.search + window.location.hash,
            r: reason
        });
        window.location.replace(rateLimitedPath + '?' + params.toString());
    }

    window.FoxURLRateLimit = {
        attempt: function (action, actionCooldownMs) {
            const now = Date.now();
            const cooldowns = [
                { key: 'all-actions', duration: generalCooldownMs },
                { key: action, duration: Math.max(generalCooldownMs, actionCooldownMs || 0) }
            ];

            let waitMs = 0;
            cooldowns.forEach(function (cooldown) {
                const remaining = getLastAttempt(cooldown.key) + cooldown.duration - now;
                waitMs = Math.max(waitMs, remaining);
            });

            if (waitMs > 0) {
                redirectToRateLimit(waitMs);
                return false;
            }

            cooldowns.forEach(function (cooldown) {
                window.localStorage.setItem(storagePrefix + cooldown.key, String(now));
            });
            return true;
        }
    };
}());
