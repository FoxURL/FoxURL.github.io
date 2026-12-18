(function () {
    'use strict';

    // Set this to the deployed Web App URL for cloud/dev/testing/p.gs.
    const API_URL = 'https://script.google.com/macros/s/AKfycby--7P7rJ72IZtlPdrDG4l2mJEYheFwDbL8pv3ubG4I3HGd5eTQgZw-92p4FbgbaafofQ/exec';
    const TOKEN_PATTERN = /^[a-f0-9]{64}$/i;

    async function request(payload) {
        if (!API_URL) {
            throw new Error('QR sign-in is not connected yet. Deploy cloud/dev/testing/p.gs as a Web App and add its URL in login/qr-auth.js.');
        }

        let response;
        try {
            response = await fetch(API_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
                body: JSON.stringify(payload),
                cache: 'no-store',
                credentials: 'omit',
                referrerPolicy: 'no-referrer'
            });
        } catch (error) {
            throw new Error('Could not reach the QR sign-in service. Check your connection and try again.');
        }

        if (!response.ok) {
            throw new Error('The QR sign-in service returned an error. Please try again later.');
        }

        let result;
        try {
            result = await response.json();
        } catch (error) {
            throw new Error('The QR sign-in service returned an invalid response.');
        }

        if (!result || typeof result !== 'object') {
            throw new Error('The QR sign-in service returned an invalid response.');
        }

        return result;
    }

    function validateToken(token, label) {
        if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
            throw new Error('This sign-in link is invalid. Return to FoxURL and generate a new QR code.');
        }
    }

    function getClientId() {
        const storageKey = 'foxurl.qr.rateLimitId';
        let clientId;
        try {
            clientId = localStorage.getItem(storageKey);
        } catch (error) {
            throw new Error('Enable browser storage to use QR sign-in.');
        }

        if (TOKEN_PATTERN.test(clientId || '')) return clientId;
        if (!window.crypto || typeof window.crypto.getRandomValues !== 'function') {
            throw new Error('Secure random generation is unavailable in this browser.');
        }

        const bytes = new Uint8Array(32);
        window.crypto.getRandomValues(bytes);
        clientId = Array.from(bytes, function (byte) {
            return byte.toString(16).padStart(2, '0');
        }).join('');

        try {
            localStorage.setItem(storageKey, clientId);
        } catch (error) {
            throw new Error('Enable browser storage to use QR sign-in.');
        }
        return clientId;
    }

    window.FoxURLQrAuth = Object.freeze({
        createChallenge: function () {
            return request({ action: 'create', clientId: getClientId() });
        },
        approveChallenge: function (challenge, email) {
            validateToken(challenge, 'challenge');
            if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                throw new Error('No valid FoxURL account is signed in on this device.');
            }
            return request({ action: 'approve', challenge: challenge, email: email });
        },
        pollChallenge: function (challenge, pollToken) {
            validateToken(challenge, 'challenge');
            validateToken(pollToken, 'poll token');
            return request({ action: 'poll', challenge: challenge, pollToken: pollToken });
        },
        completeChallenge: function (challenge, pollToken) {
            validateToken(challenge, 'challenge');
            validateToken(pollToken, 'poll token');
            return request({ action: 'complete', challenge: challenge, pollToken: pollToken });
        },
        cancelChallenge: function (challenge, pollToken) {
            validateToken(challenge, 'challenge');
            validateToken(pollToken, 'poll token');
            return request({ action: 'cancel', challenge: challenge, pollToken: pollToken });
        }
    });
}());
