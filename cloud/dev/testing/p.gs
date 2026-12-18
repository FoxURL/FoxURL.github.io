const QR_CHALLENGE_TTL_SECONDS = 180;
const QR_CREATE_COOLDOWN_SECONDS = 5;
const QR_CHALLENGE_PREFIX = 'foxurl_qr_v1_';

// Approval trusts the scanning browser's saved FoxURL email, matching the current client-side login model.
// This is a short-lived account handoff, not a server-verified authentication session.
function doPost(e) {
  try {
    if (!e || !e.postData || typeof e.postData.contents !== 'string') {
      return qrJsonResponse({ success: false, message: 'A JSON request body is required.' });
    }
    if (e.postData.contents.length > 2048) {
      return qrJsonResponse({ success: false, message: 'The request body is too large.' });
    }

    let request;
    try {
      request = JSON.parse(e.postData.contents);
    } catch (error) {
      return qrJsonResponse({ success: false, message: 'The request body is not valid JSON.' });
    }

    if (!request || typeof request.action !== 'string') {
      return qrJsonResponse({ success: false, message: 'A QR sign-in action is required.' });
    }

    switch (request.action) {
      case 'create':
        return qrJsonResponse(qrCreateChallenge(request));
      case 'approve':
        return qrJsonResponse(qrApproveChallenge(request));
      case 'poll':
        return qrJsonResponse(qrPollChallenge(request));
      case 'complete':
        return qrJsonResponse(qrCompleteChallenge(request));
      case 'cancel':
        return qrJsonResponse(qrCancelChallenge(request));
      default:
        return qrJsonResponse({ success: false, message: 'Unknown QR sign-in action.' });
    }
  } catch (error) {
    console.error('QR sign-in request failed:', error);
    return qrJsonResponse({
      success: false,
      message: 'The QR sign-in service could not complete this request. Please try again.'
    });
  }
}

function doGet() {
  return qrJsonResponse({
    success: false,
    message: 'Send QR sign-in requests using POST.'
  });
}

function qrCreateChallenge(request) {
  return qrWithLock(function () {
    const clientId = qrValidateToken(request.clientId, 'client ID');
    if (!clientId.success) return clientId;

    const cache = CacheService.getScriptCache();
    // This client-generated ID is only a best-effort rate-limit key, never proof of account identity.
    const rateLimitKey = 'foxurl_qr_rate_' + qrHash(clientId.value).substring(0, 32);
    if (cache.get(rateLimitKey)) {
      return {
        success: false,
        status: 'rate-limited',
        message: 'Please wait a few seconds before generating another QR code.'
      };
    }
    cache.put(rateLimitKey, '1', QR_CREATE_COOLDOWN_SECONDS);

    const challenge = qrRandomToken();
    const pollToken = qrRandomToken();
    const expiresAt = Date.now() + QR_CHALLENGE_TTL_SECONDS * 1000;
    const record = {
      status: 'pending',
      pollTokenHash: qrHash(pollToken),
      createdAt: Date.now(),
      expiresAt: expiresAt
    };

    cache.put(
      QR_CHALLENGE_PREFIX + challenge,
      JSON.stringify(record),
      QR_CHALLENGE_TTL_SECONDS
    );

    return {
      success: true,
      challenge: challenge,
      pollToken: pollToken,
      expiresInSeconds: QR_CHALLENGE_TTL_SECONDS
    };
  });
}

function qrApproveChallenge(request) {
  const challenge = qrValidateToken(request.challenge, 'challenge');
  if (!challenge.success) return challenge;

  if (typeof request.email !== 'string') {
    return { success: false, message: 'A signed-in FoxURL email is required to approve this request.' };
  }
  const email = request.email.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, message: 'The signed-in FoxURL email is invalid.' };
  }

  return qrWithLock(function () {
    const cache = CacheService.getScriptCache();
    const cacheKey = QR_CHALLENGE_PREFIX + challenge.value;
    const record = qrReadRecord(cache, cacheKey);
    if (!record || record.expiresAt <= Date.now()) {
      cache.remove(cacheKey);
      return { success: false, status: 'expired', message: 'This QR sign-in request has expired.' };
    }
    if (record.status !== 'pending') {
      return { success: false, status: 'already-used', message: 'This QR sign-in request has already been approved or cancelled.' };
    }

    record.status = 'approved';
    record.email = email;
    qrWriteRecord(cache, cacheKey, record);
    return { success: true, status: 'approved' };
  });
}

function qrPollChallenge(request) {
  const challenge = qrValidateToken(request.challenge, 'challenge');
  if (!challenge.success) return challenge;
  const pollToken = qrValidateToken(request.pollToken, 'poll token');
  if (!pollToken.success) return pollToken;

  return qrWithLock(function () {
    const cache = CacheService.getScriptCache();
    const cacheKey = QR_CHALLENGE_PREFIX + challenge.value;
    const record = qrReadRecord(cache, cacheKey);
    if (!record || record.expiresAt <= Date.now()) {
      cache.remove(cacheKey);
      return { success: false, status: 'expired', message: 'This QR sign-in request has expired.' };
    }
    if (!qrConstantTimeEquals(record.pollTokenHash, qrHash(pollToken.value))) {
      return { success: false, message: 'The QR sign-in request could not be verified.' };
    }
    if (record.status === 'pending') {
      return { success: true, status: 'pending' };
    }
    if (record.status === 'approved' && typeof record.email === 'string') {
      return { success: true, status: 'approved', email: record.email };
    }
    return { success: false, status: 'expired', message: 'This QR sign-in request is no longer available.' };
  });
}

function qrCompleteChallenge(request) {
  return qrEndChallenge(request, false);
}

function qrCancelChallenge(request) {
  return qrEndChallenge(request, true);
}

function qrEndChallenge(request, allowPending) {
  const challenge = qrValidateToken(request.challenge, 'challenge');
  if (!challenge.success) return challenge;
  const pollToken = qrValidateToken(request.pollToken, 'poll token');
  if (!pollToken.success) return pollToken;

  return qrWithLock(function () {
    const cache = CacheService.getScriptCache();
    const cacheKey = QR_CHALLENGE_PREFIX + challenge.value;
    const record = qrReadRecord(cache, cacheKey);
    if (!record) {
      return { success: false, status: 'expired', message: 'This QR sign-in request has expired.' };
    }
    if (!qrConstantTimeEquals(record.pollTokenHash, qrHash(pollToken.value))) {
      return { success: false, message: 'The QR sign-in request could not be verified.' };
    }
    if (record.expiresAt <= Date.now()) {
      cache.remove(cacheKey);
      return { success: false, status: 'expired', message: 'This QR sign-in request has expired.' };
    }
    if (!allowPending && record.status !== 'approved') {
      return { success: false, message: 'The QR sign-in request has not been approved yet.' };
    }

    cache.remove(cacheKey);
    return { success: true, status: allowPending ? 'cancelled' : 'completed' };
  });
}

function qrWithLock(callback) {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

function qrReadRecord(cache, cacheKey) {
  const stored = cache.get(cacheKey);
  return stored ? JSON.parse(stored) : null;
}

function qrWriteRecord(cache, cacheKey, record) {
  const ttl = Math.max(1, Math.ceil((record.expiresAt - Date.now()) / 1000));
  cache.put(cacheKey, JSON.stringify(record), ttl);
}

function qrValidateToken(value, label) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) {
    return { success: false, message: 'The ' + label + ' is invalid.' };
  }
  return { success: true, value: value.toLowerCase() };
}

function qrRandomToken() {
  return Utilities.getUuid().replace(/-/g, '').toLowerCase() +
    Utilities.getUuid().replace(/-/g, '').toLowerCase();
}

function qrHash(value) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(value),
    Utilities.Charset.UTF_8
  );
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/, '');
}

function qrConstantTimeEquals(first, second) {
  if (typeof first !== 'string' || typeof second !== 'string' || first.length !== second.length) {
    return false;
  }

  let difference = 0;
  for (let index = 0; index < first.length; index += 1) {
    difference |= first.charCodeAt(index) ^ second.charCodeAt(index);
  }
  return difference === 0;
}

function qrJsonResponse(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}