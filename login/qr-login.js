(function () {
    'use strict';

    const qrFrame = document.getElementById('qr-frame');
    const qrCode = document.getElementById('qr-code');
    const status = document.getElementById('qr-status');
    const expiry = document.getElementById('qr-expiry');
    const copyButton = document.getElementById('qr-copy-link');
    const newCodeButton = document.getElementById('qr-new-code');
    const ttlSeconds = 180;
    let activeChallenge = null;
    let pollTimeout = null;
    let expiryInterval = null;
    let expiresAt = 0;

    function showStatus(message, state) {
        status.textContent = message;
        status.dataset.state = state || '';
    }

    function stopTimers() {
        if (pollTimeout !== null) {
            window.clearTimeout(pollTimeout);
            pollTimeout = null;
        }
        if (expiryInterval !== null) {
            window.clearInterval(expiryInterval);
            expiryInterval = null;
        }
    }

    function showExpired() {
        stopTimers();
        activeChallenge = null;
        qrFrame.hidden = true;
        copyButton.hidden = true;
        expiry.hidden = true;
        newCodeButton.hidden = false;
        showStatus('This QR code has expired. Generate a new one to try again.', 'error');
    }

    function updateCountdown() {
        const remainingSeconds = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
        if (remainingSeconds === 0) {
            showExpired();
            return;
        }

        const minutes = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
        const seconds = String(remainingSeconds % 60).padStart(2, '0');
        expiry.textContent = 'Expires in ' + minutes + ':' + seconds;
    }

    function schedulePoll(delayMs) {
        if (!activeChallenge || Date.now() >= expiresAt) {
            showExpired();
            return;
        }
        pollTimeout = window.setTimeout(pollChallenge, delayMs);
    }

    async function pollChallenge() {
        if (!activeChallenge) return;

        try {
            const result = await window.FoxURLQrAuth.pollChallenge(
                activeChallenge.id,
                activeChallenge.pollToken
            );

            if (!result.success) {
                if (result.status === 'expired' || result.status === 'cancelled') {
                    showExpired();
                    return;
                }
                throw new Error(result.message || 'Could not check this sign-in request.');
            }

            if (result.status === 'approved') {
                if (typeof result.email !== 'string' || !result.email.includes('@')) {
                    throw new Error('The approved sign-in did not include a valid account.');
                }

                try {
                    localStorage.setItem('foxurl.signin.email', result.email.trim());
                    localStorage.setItem('foxurl.signin.method', 'qr');
                    localStorage.setItem('foxurl.signin.lastLogin', new Date().toISOString());
                    window.FoxURLAccountHistory.recordAuthenticatedAccount({
                        email: result.email.trim(),
                        method: 'qr'
                    });
                } catch (error) {
                    showStatus('Sign-in was approved, but FoxURL could not save it. Enable browser storage and try again.', 'error');
                    schedulePoll(5000);
                    return;
                }

                stopTimers();
                showStatus('Approved as ' + result.email + '. Signing you in...', 'success');

                try {
                    const completion = await window.FoxURLQrAuth.completeChallenge(
                        activeChallenge.id,
                        activeChallenge.pollToken
                    );
                    if (!completion.success) {
                        showStatus('Signed in. The QR request will expire automatically.', 'success');
                    }
                } catch (error) {
                    showStatus('Signed in. The QR request will expire automatically.', 'success');
                }

                window.setTimeout(function () {
                    window.location.assign('/');
                }, 900);
                return;
            }

            if (result.status !== 'pending') {
                throw new Error('The QR sign-in service returned an unexpected status.');
            }

            showStatus('Waiting for approval from your signed-in device…');
            schedulePoll(2500);
        } catch (error) {
            if (Date.now() >= expiresAt) {
                showExpired();
                return;
            }
            showStatus(error.message || 'Could not check the sign-in request. Retrying…', 'error');
            schedulePoll(5000);
        }
    }

    async function createChallenge() {
        stopTimers();
        newCodeButton.disabled = true;
        copyButton.hidden = true;
        expiry.hidden = true;
        qrFrame.hidden = true;
        showStatus('Preparing a sign-in code...');

        try {
            if (typeof window.QRCode !== 'function') {
                throw new Error('The QR code generator could not be loaded. Check your connection and try again.');
            }

            if (activeChallenge) {
                const cancelled = await window.FoxURLQrAuth.cancelChallenge(
                    activeChallenge.id,
                    activeChallenge.pollToken
                );
                if (!cancelled.success) {
                    throw new Error(cancelled.message || 'Could not invalidate the previous QR code.');
                }
                activeChallenge = null;
            }

            const result = await window.FoxURLQrAuth.createChallenge();
            if (!result.success) {
                throw new Error(result.message || 'Could not create a sign-in QR code.');
            }
            if (
                typeof result.challenge !== 'string' ||
                !/^[a-f0-9]{64}$/i.test(result.challenge) ||
                typeof result.pollToken !== 'string' ||
                !/^[a-f0-9]{64}$/i.test(result.pollToken)
            ) {
                throw new Error('The QR sign-in service returned an invalid challenge.');
            }
            const serverTtl = Number(result.expiresInSeconds);
            if (!Number.isFinite(serverTtl) || serverTtl <= 0) {
                throw new Error('The QR sign-in service returned an invalid expiration time.');
            }

            const challengeUrl = new URL('https://foxurl.github.io/challenge.html');
            challengeUrl.searchParams.set('c', result.challenge);

            qrCode.textContent = '';
            new window.QRCode(qrCode, {
                text: challengeUrl.toString(),
                width: 180,
                height: 180,
                correctLevel: window.QRCode.CorrectLevel.H
            });

            activeChallenge = {
                id: result.challenge,
                pollToken: result.pollToken,
                url: challengeUrl.toString()
            };
            expiresAt = Date.now() + Math.min(ttlSeconds, serverTtl) * 1000;
            qrFrame.hidden = false;
            copyButton.hidden = false;
            newCodeButton.hidden = false;
            expiry.hidden = false;
            showStatus('Scan this code with a device already signed in to FoxURL.');
            updateCountdown();
            expiryInterval = window.setInterval(updateCountdown, 1000);
            schedulePoll(1500);
        } catch (error) {
            activeChallenge = null;
            newCodeButton.hidden = false;
            showStatus(error.message || 'Could not create a sign-in QR code.', 'error');
        } finally {
            newCodeButton.disabled = false;
        }
    }

    copyButton.addEventListener('click', async function () {
        if (!activeChallenge) return;
        try {
            await navigator.clipboard.writeText(activeChallenge.url);
            showStatus('Sign-in link copied. Open it on your signed-in device.', 'success');
        } catch (error) {
            showStatus('Could not copy the sign-in link. Scan the QR code instead.', 'error');
        }
    });

    newCodeButton.addEventListener('click', createChallenge);
    createChallenge();
}());
