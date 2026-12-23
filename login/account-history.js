(function () {
    'use strict';

    const STORAGE_KEY = 'foxurl.signin.accounts.v1';
    const MIGRATION_KEY = 'foxurl.signin.accounts.migrated';
    const DAY_MS = 24 * 60 * 60 * 1000;
    const REAUTH_AFTER_MS = 7 * DAY_MS;
    const EXPIRE_AFTER_MS = 30 * DAY_MS;
    const MAX_ACCOUNTS = 3;
    const METHODS = new Set([
        'bluesky',
        'dropbox',
        'email',
        'github',
        'gitlab',
        'google',
        'passkey',
        'qr'
    ]);
    const REAUTH_PATHS = {
        bluesky: '/login/bluesky/',
        dropbox: '/login/dropbox/',
        email: '/login/email/',
        github: '/login/github/',
        gitlab: '/login/?reauth=gitlab',
        google: '/login/google/',
        passkey: '/login/passkey/',
        qr: '/login/device/'
    };

    function storageGet(key) {
        try {
            return window.localStorage.getItem(key);
        } catch (error) {
            throw new Error('Saved accounts are unavailable. Enable browser storage and try again.');
        }
    }

    function storageSet(key, value) {
        try {
            window.localStorage.setItem(key, value);
        } catch (error) {
            throw new Error('FoxURL could not save this account. Enable browser storage and try again.');
        }
    }

    function storageRemove(key) {
        try {
            window.localStorage.removeItem(key);
        } catch (error) {
            throw new Error('FoxURL could not update this account. Enable browser storage and try again.');
        }
    }

    function normalizeAccount(account) {
        if (!account || typeof account !== 'object' || !METHODS.has(account.method)) return null;

        const email = typeof account.email === 'string' && account.email.trim().includes('@')
            ? account.email.trim()
            : '';
        const subject = typeof account.subject === 'string' ? account.subject.trim() : '';
        if (!email && !subject) return null;

        const lastUsedAt = Number(account.lastUsedAt);
        const lastAuthenticatedAt = Number(account.lastAuthenticatedAt);
        if (
            !Number.isFinite(lastUsedAt) ||
            !Number.isFinite(lastAuthenticatedAt) ||
            lastUsedAt <= 0 ||
            lastAuthenticatedAt <= 0
        ) {
            return null;
        }

        return {
            email,
            subject,
            label: typeof account.label === 'string' ? account.label.trim() : '',
            displayName: typeof account.displayName === 'string' ? account.displayName.trim() : '',
            method: account.method,
            lastUsedAt,
            lastAuthenticatedAt
        };
    }

    function identityKey(account) {
        return account.email
            ? 'email:' + account.email.toLowerCase()
            : account.method + ':' + account.subject;
    }

    function saveAccounts(accounts) {
        storageSet(STORAGE_KEY, JSON.stringify(accounts));
    }

    function loadAccounts() {
        const raw = storageGet(STORAGE_KEY);
        let accounts = [];
        if (raw) {
            let parsed;
            try {
                parsed = JSON.parse(raw);
            } catch (error) {
                throw new Error('Saved account data is invalid. Clear FoxURL site data and sign in again.');
            }
            if (!Array.isArray(parsed)) {
                throw new Error('Saved account data is invalid. Clear FoxURL site data and sign in again.');
            }
            accounts = parsed.map(normalizeAccount).filter(Boolean);
        }

        let changed = !raw || JSON.stringify(accounts) !== raw;
        if (storageGet(MIGRATION_KEY) !== '1') {
            const legacyAccount = normalizeAccount({
                email: storageGet('foxurl.signin.email'),
                subject: storageGet('foxurl.signin.subject'),
                label: storageGet('foxurl.signin.label'),
                method: storageGet('foxurl.signin.method'),
                lastUsedAt: Date.parse(storageGet('foxurl.signin.lastLogin') || ''),
                lastAuthenticatedAt: Date.parse(storageGet('foxurl.signin.lastLogin') || '')
            });
            if (legacyAccount) {
                const legacyKey = identityKey(legacyAccount);
                if (!accounts.some(account => identityKey(account) === legacyKey)) {
                    accounts.push(legacyAccount);
                }
            }
            storageSet(MIGRATION_KEY, '1');
            changed = true;
        }

        const now = Date.now();
        accounts = accounts.filter(account =>
            account.lastUsedAt <= now &&
            account.lastAuthenticatedAt <= now &&
            now - account.lastUsedAt < EXPIRE_AFTER_MS
        );
        accounts.sort((left, right) => right.lastUsedAt - left.lastUsedAt);
        accounts = accounts.slice(0, MAX_ACCOUNTS);

        if (changed || JSON.stringify(accounts) !== raw) {
            saveAccounts(accounts);
        }
        return accounts;
    }

    function recordAuthenticatedAccount(details) {
        const now = Date.now();
        const account = normalizeAccount({
            email: details.email,
            subject: details.subject,
            label: details.label,
            displayName: details.displayName,
            method: details.method,
            lastUsedAt: now,
            lastAuthenticatedAt: now
        });
        if (!account) {
            throw new Error('FoxURL could not save this account because its identity is incomplete.');
        }

        const key = identityKey(account);
        const accounts = loadAccounts().filter(existing => identityKey(existing) !== key);
        accounts.push(account);
        accounts.sort((left, right) => right.lastUsedAt - left.lastUsedAt);
        saveAccounts(accounts.slice(0, MAX_ACCOUNTS));
    }

    function getAccountLabel(account) {
        if (account.displayName) return account.displayName;
        if (account.label) return account.label;
        const localPart = account.email.split('@')[0];
        return localPart.replace(/[._-]+/g, ' ').replace(/\b\w/g, character => character.toUpperCase());
    }

    function getInitials(label) {
        const words = label.trim().split(/\s+/).filter(Boolean);
        if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase();
        return label.slice(0, 2).toUpperCase();
    }

    function formatRemainingDays(account, now) {
        const remainingDays = Math.max(1, Math.ceil((account.lastUsedAt + EXPIRE_AFTER_MS - now) / DAY_MS));
        return remainingDays + (remainingDays === 1 ? ' day' : ' days');
    }

    function restoreAccount(account) {
        const now = Date.now();
        if (now - account.lastUsedAt >= REAUTH_AFTER_MS) {
            window.location.assign(REAUTH_PATHS[account.method]);
            return;
        }

        const accounts = loadAccounts();
        const activeAccount = accounts.find(item => identityKey(item) === identityKey(account));
        if (!activeAccount) {
            renderAccounts();
            return;
        }
        activeAccount.lastUsedAt = now;
        accounts.sort((left, right) => right.lastUsedAt - left.lastUsedAt);
        saveAccounts(accounts);

        if (activeAccount.email) {
            storageSet('foxurl.signin.email', activeAccount.email);
        } else {
            storageRemove('foxurl.signin.email');
        }
        if (activeAccount.subject) {
            storageSet('foxurl.signin.subject', activeAccount.subject);
        } else {
            storageRemove('foxurl.signin.subject');
        }
        if (activeAccount.label) {
            storageSet('foxurl.signin.label', activeAccount.label);
        } else {
            storageRemove('foxurl.signin.label');
        }
        storageSet('foxurl.signin.method', activeAccount.method);
        storageSet('foxurl.signin.lastLogin', new Date(activeAccount.lastAuthenticatedAt).toISOString());
        window.location.assign('/');
    }

    function touchCurrentAccount() {
        const email = storageGet('foxurl.signin.email') || '';
        const subject = storageGet('foxurl.signin.subject') || '';
        if (!email && !subject) return;

        const account = loadAccounts().find(item =>
            (email && item.email.toLowerCase() === email.toLowerCase()) ||
            (subject && item.subject === subject)
        );
        if (!account) return;

        account.lastUsedAt = Date.now();
        const accounts = loadAccounts().map(item =>
            identityKey(item) === identityKey(account) ? account : item
        );
        accounts.sort((left, right) => right.lastUsedAt - left.lastUsedAt);
        saveAccounts(accounts);
    }

    function renderAccounts() {
        const section = document.getElementById('saved-accounts');
        const list = document.getElementById('saved-account-list');
        if (!section || !list) return;

        const accounts = loadAccounts();
        const now = Date.now();
        list.replaceChildren();
        section.hidden = accounts.length === 0;

        accounts.forEach(function (account, index) {
            const label = getAccountLabel(account);
            const remaining = formatRemainingDays(account, now);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'saved-account-card';
            button.setAttribute('aria-label', 'Continue as ' + label + '. Expires in ' + remaining + '.');

            const avatar = document.createElement('span');
            avatar.className = 'saved-account-avatar' + (index === 1 ? ' saved-account-avatar-alt' : index === 2 ? ' saved-account-avatar-third' : '');
            avatar.setAttribute('aria-hidden', 'true');
            avatar.textContent = getInitials(label);

            const details = document.createElement('span');
            details.className = 'saved-account-details';
            const name = document.createElement('span');
            name.className = 'saved-account-name';
            name.textContent = label;
            const identity = document.createElement('span');
            identity.className = 'saved-account-email';
            identity.textContent = account.email || account.label || account.subject;
            details.append(name, identity);

            const expiry = document.createElement('span');
            expiry.className = 'saved-account-expiry';
            const expiryLabel = document.createElement('span');
            expiryLabel.textContent = 'Expires in';
            const expiryValue = document.createElement('strong');
            expiryValue.textContent = remaining;
            expiry.append(expiryLabel, expiryValue);

            button.append(avatar, details, expiry);
            button.addEventListener('click', function () {
                try {
                    restoreAccount(account);
                } catch (error) {
                    const hubAlert = document.getElementById('hub-alert');
                    if (hubAlert) {
                        hubAlert.className = 'alert alert-error';
                        hubAlert.textContent = error.message || 'FoxURL could not continue with this account.';
                        hubAlert.style.display = 'block';
                    }
                }
            });
            list.appendChild(button);
        });
    }

    window.FoxURLAccountHistory = {
        loadAccounts,
        recordAuthenticatedAccount,
        renderAccounts,
        touchCurrentAccount
    };
}());
