/**
 * FoxURL Secure Verification & Login Backend (GET-based with Location, Device Info & Custom Alias)
 * Deployed as a Web App (Execute as: Me, Access: Anyone)
 */

const scriptProperties = PropertiesService.getScriptProperties();

function doGet(e) {
  try {
    const params = e.parameter;
    const action = params.action;
    const email = params.email;
    const clientIp = params.ip || "Unknown IP";
    const clientLocation = params.location || "Unknown Location";
    const clientDevice = params.device || "Unknown Device";

    if (action === "send_code") {
      return handleSendCode(email, clientIp, clientLocation, clientDevice);
    } else if (action === "verify_code") {
      return handleVerifyCode(email, params.code, clientIp, clientLocation, clientDevice);
    } else {
      return jsonResponse({ success: false, message: "Invalid action." });
    }
  } catch (err) {
    return jsonResponse({ success: false, message: "Server error: " + err.toString() });
  }
}

function doPost(e) {
  return doGet(e);
}

/**
 * Generates a 6-digit code, stores it with a 5-minute timeout, and emails it with IP, location, and device details.
 */
function handleSendCode(email, clientIp, clientLocation, clientDevice) {
  if (!email || !email.includes("@")) {
    return jsonResponse({ success: false, message: "Invalid email address." });
  }

  const code = Math.floor(100000 + Math.random() * 900000).toString();
  
  const record = {
    code: code,
    createdAt: new Date().getTime(),
    attemptsLeft: 3,
    maxAttempts: 3,
    initialCheckDone: false
  };

  const storageKey = "auth_" + email.toLowerCase().trim();
  scriptProperties.setProperty(storageKey, JSON.stringify(record));

  sendProfessionalEmail(email, "Your FoxURL Verification Code", getVerificationEmailHtml(code, clientIp, clientLocation, clientDevice));

  return jsonResponse({ success: true, message: "Verification code sent." });
}

/**
 * Verifies the code with smart typo detection and security emails.
 */
function handleVerifyCode(email, userCode, clientIp, clientLocation, clientDevice) {
  if (!email || !userCode) {
    return jsonResponse({ success: false, message: "Email and code are required." });
  }

  const storageKey = "auth_" + email.toLowerCase().trim();
  const rawRecord = scriptProperties.getProperty(storageKey);

  if (!rawRecord) {
    return jsonResponse({ success: false, message: "Code has expired or does not exist. Please request a new one." });
  }

  const record = JSON.parse(rawRecord);
  const now = new Date().getTime();
  const fiveMinutes = 5 * 60 * 1000;

  if (now - record.createdAt > fiveMinutes) {
    scriptProperties.deleteProperty(storageKey);
    return jsonResponse({ success: false, message: "Code has expired (5-minute limit reached)." });
  }

  if (!record.initialCheckDone) {
    record.initialCheckDone = true;
    const diff = getDigitDifference(record.code, userCode);
    if (diff === 1) {
      record.attemptsLeft = 3;
    } else {
      record.attemptsLeft = 2;
    }
  }

  if (record.code === userCode.toString().trim()) {
    scriptProperties.deleteProperty(storageKey);

    sendProfessionalEmail(
      email, 
      "Successful Sign-In to FoxURL", 
      getSuccessEmailHtml(clientIp, clientLocation, clientDevice, new Date().toUTCString())
    );

    return jsonResponse({ success: true, message: "Login successful!" });
  } else {
    record.attemptsLeft -= 1;

    if (record.attemptsLeft <= 0) {
      scriptProperties.deleteProperty(storageKey);

      sendProfessionalEmail(
        email, 
        "Security Alert: Unauthorized Access Attempt", 
        getCriticalAlertEmailHtml(clientIp, clientLocation, clientDevice, new Date().toUTCString())
      );

      return jsonResponse({ 
        success: false, 
        locked: true, 
        message: "Maximum attempts exceeded. Code invalidated for security." 
      });
    } else {
      scriptProperties.setProperty(storageKey, JSON.stringify(record));

      sendProfessionalEmail(
        email, 
        "Suspicious Attempt to Sign Into FoxURL", 
        getSuspiciousEmailHtml(clientIp, clientLocation, clientDevice, record.attemptsLeft, new Date().toUTCString())
      );

      return jsonResponse({ 
        success: false, 
        attemptsLeft: record.attemptsLeft, 
        message: `Incorrect code. You have ${record.attemptsLeft} attempt(s) remaining.` 
      });
    }
  }
}

function getDigitDifference(correct, input) {
  let diffCount = 0;
  const cStr = correct.toString();
  const iStr = input.toString().padEnd(cStr.length, ' ');
  for (let i = 0; i < cStr.length; i++) {
    if (cStr[i] !== iStr[i]) {
      diffCount++;
    }
  }
  return diffCount;
}

function sendProfessionalEmail(recipient, subject, htmlBody) {
  GmailApp.sendEmail(recipient, subject, "", {
    from: "foxurl.au+accountsecuritynoreply@gmail.com",
    name: "FoxURL Account Security",
    noReply: true,
    htmlBody: htmlBody
  });
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ================= HTML EMAIL TEMPLATES ================= */

function getVerificationEmailHtml(code, ip, location, device) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 8px; background-color: #f9f9f9;">
      <h2 style="color: #2c3e50; text-align: center;">FoxURL Account Verification</h2>
      <p style="font-size: 16px; color: #333;">Hello,</p>
      <p style="font-size: 16px; color: #333;">You requested a verification code to sign into your FoxURL account. Please use the secure code below:</p>
      <div style="text-align: center; margin: 30px 0;">
        <span style="font-size: 36px; font-weight: bold; letter-spacing: 6px; background-color: #ffffff; padding: 15px 25px; border: 1px solid #dcdcdc; border-radius: 6px; color: #ff6600;">${code}</span>
      </div>
      <div style="background-color: #ffffff; padding: 12px; border-left: 4px solid #ff6600; margin: 20px 0; border-radius: 4px;">
        <p style="margin: 4px 0; font-size: 13px; color: #555;"><strong>Device / Browser:</strong> ${device}</p>
        <p style="margin: 4px 0; font-size: 13px; color: #555;"><strong>IP Address:</strong> ${ip}</p>
        <p style="margin: 4px 0; font-size: 13px; color: #555;"><strong>Estimated Location:</strong> ${location}</p>
      </div>
      <p style="font-size: 14px; color: #666; text-align: center;">This code will expire in <strong>5 minutes</strong>.</p>
      <p style="font-size: 12px; color: #999; text-align: center; margin-top: 30px;">If you did not request this, please ignore this email.</p>
    </div>
  `;
}

function getSuccessEmailHtml(ip, location, device, time) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #d4edda; border-radius: 8px; background-color: #f8f9fa;">
      <h2 style="color: #28a745; text-align: center;">Successful Sign-In</h2>
      <p style="font-size: 16px; color: #333;">Your email was used to sign into <strong>FoxURL</strong> successfully.</p>
      <div style="background-color: #ffffff; padding: 15px; border-left: 4px solid #28a745; margin: 20px 0; border-radius: 4px;">
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>Device / Browser:</strong> ${device}</p>
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>IP Address:</strong> ${ip}</p>
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>Estimated Location:</strong> ${location}</p>
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>Timestamp:</strong> ${time}</p>
      </div>
    </div>
  `;
}

function getSuspiciousEmailHtml(ip, location, device, attemptsLeft, time) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ffeeba; border-radius: 8px; background-color: #fff3cd;">
      <h2 style="color: #856404; text-align: center;">⚠️ Suspicious Sign-In Attempt</h2>
      <p style="font-size: 16px; color: #333;">We detected an incorrect verification code entered for your FoxURL account.</p>
      <div style="background-color: #ffffff; padding: 15px; border-left: 4px solid #ffc107; margin: 20px 0; border-radius: 4px;">
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>Device / Browser:</strong> ${device}</p>
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>IP Address:</strong> ${ip}</p>
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>Estimated Location:</strong> ${location}</p>
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>Attempts Remaining:</strong> ${attemptsLeft}</p>
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>Timestamp:</strong> ${time}</p>
      </div>
    </div>
  `;
}

function getCriticalAlertEmailHtml(ip, location, device, time) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #f5c6cb; border-radius: 8px; background-color: #f8d7da;">
      <h2 style="color: #721c24; text-align: center;">🚨 Security Alert: Access Blocked</h2>
      <p style="font-size: 16px; color: #333;">Somebody tried to access your <strong>FoxURL</strong> account and exceeded maximum incorrect attempts.</p>
      <div style="background-color: #ffffff; padding: 15px; border-left: 4px solid #dc3545; margin: 20px 0; border-radius: 4px;">
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>Device / Browser:</strong> ${device}</p>
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>IP Address:</strong> ${ip}</p>
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>Estimated Location:</strong> ${location}</p>
        <p style="margin: 5px 0; font-size: 14px; color: #555;"><strong>Timestamp:</strong> ${time}</p>
      </div>
    </div>
  `;
}