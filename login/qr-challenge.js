(function () {
    'use strict';

    const challenge = new URLSearchParams(window.location.search).get('c');
    const alertBox = document.getElementById('challenge-alert');
    const status = document.getElementById('challenge-status');
    const panel = document.getElementById('approval-panel');
    const emailLabel = document.getElementById('approval-email');
    const approveButton = document.getElementById('approve-signin');
    let signedInEmail = '';

    function showError(message) {
        alertBox.textContent = message;
        alertBox.hidden = false;
        status.textContent = '';
    }

    if (typeof challenge !== 'string' || !/^[a-f0-9]{64}$/i.test(challenge)) {
        showError('This sign-in link is invalid. Return to FoxURL and generate a new QR code.');
        return;
    }

    try {
        signedInEmail = localStorage.getItem('foxurl.signin.email') || '';
    } catch (error) {
        showError("FoxURL could not read this device's sign-in. Enable browser storage and try again.");
        return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signedInEmail)) {
        showError('This device is not signed in to FoxURL. Sign in here first, then scan the QR code again.');
        return;
    }

    emailLabel.textContent = signedInEmail;
    panel.hidden = false;
    status.textContent = '';

    approveButton.addEventListener('click', async function () {
        approveButton.disabled = true;
        approveButton.textContent = 'Approving...';
        alertBox.hidden = true;

        try {
            const currentEmail = localStorage.getItem('foxurl.signin.email') || '';
            if (currentEmail !== signedInEmail) {
                throw new Error('The signed-in account on this device changed. Refresh this page and try again.');
            }

            const result = await window.FoxURLQrAuth.approveChallenge(challenge, signedInEmail);
            if (!result.success) {
                throw new Error(result.message || 'This sign-in request could not be approved.');
            }

            panel.hidden = true;
            status.textContent = 'Sign-in approved. Return to the device that displayed the QR code.';
            status.dataset.state = 'success';
        } catch (error) {
            showError(error.message || 'This sign-in request could not be approved.');
            approveButton.disabled = false;
            approveButton.textContent = 'Approve sign-in';
        }
    });
}());
