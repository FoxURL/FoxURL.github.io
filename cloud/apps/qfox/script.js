(() => {
    const form = document.getElementById("qr-form");
    const contentInput = document.getElementById("qr-content");
    const basicMode = document.getElementById("basic-mode");
    const advancedMode = document.getElementById("advanced-mode");
    const advancedOptions = document.getElementById("advanced-options");
    const message = document.getElementById("form-message");
    const result = document.getElementById("result");
    const canvas = document.getElementById("qr-canvas");
    const context = canvas.getContext("2d");
    const logoFile = document.getElementById("logo-file");
    const logoRow = document.getElementById("logo-preview-row");
    const logoPreview = document.getElementById("logo-preview");
    const downloadButton = document.getElementById("download-button");
    const downloadLabel = document.getElementById("download-label");
    const outputFormat = document.getElementById("output-format");
    const correctionSelect = document.getElementById("error-correction");
    let isAdvanced = false;
    let logoData = "";
    let latestQr = null;
    let latestUrl = "";

    function setMode(advanced) {
        isAdvanced = advanced;
        advancedOptions.hidden = !advanced;
        basicMode.classList.toggle("is-active", !advanced);
        advancedMode.classList.toggle("is-active", advanced);
        basicMode.setAttribute("aria-pressed", String(!advanced));
        advancedMode.setAttribute("aria-pressed", String(advanced));
        message.textContent = "";
        if (result.hidden) return;
        if (latestUrl) renderQr(latestUrl);
    }

    function getOptions() {
        const hasLogo = Boolean(logoData);
        return {
            foreground: document.getElementById("foreground-color").value,
            background: document.getElementById("background-color").value,
            shape: document.getElementById("module-style").value,
            correction: hasLogo ? "H" : correctionSelect.value,
            hasLogo
        };
    }

    function drawQr(qr, options) {
        const moduleCount = qr.getModuleCount();
        const quietZone = 4;
        const cells = moduleCount + quietZone * 2;
        const cellSize = canvas.width / cells;
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = options.background;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = options.foreground;

        for (let row = 0; row < moduleCount; row += 1) {
            for (let column = 0; column < moduleCount; column += 1) {
                if (!qr.isDark(row, column)) continue;
                const x = (column + quietZone) * cellSize;
                const y = (row + quietZone) * cellSize;
                if (options.shape === "round") {
                    const radius = cellSize * 0.43;
                    context.beginPath();
                    context.arc(x + cellSize / 2, y + cellSize / 2, radius, 0, Math.PI * 2);
                    context.fill();
                } else {
                    context.fillRect(x, y, Math.ceil(cellSize), Math.ceil(cellSize));
                }
            }
        }

        if (options.hasLogo) {
            const center = canvas.width / 2;
            const logoSize = canvas.width * 0.19;
            context.fillStyle = options.background;
            context.beginPath();
            context.arc(center, center, logoSize * 0.62, 0, Math.PI * 2);
            context.fill();
            context.save();
            context.beginPath();
            context.arc(center, center, logoSize / 2, 0, Math.PI * 2);
            context.clip();
            context.drawImage(logoPreview, center - logoSize / 2, center - logoSize / 2, logoSize, logoSize);
            context.restore();
        }
    }

    function buildSvg(qr, options) {
        const count = qr.getModuleCount();
        const quietZone = 4;
        const side = count + quietZone * 2;
        const pieces = [
            `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges">`,
            `<rect width="${side}" height="${side}" fill="${options.background}"/>`,
            `<g fill="${options.foreground}">`
        ];

        for (let row = 0; row < count; row += 1) {
            for (let column = 0; column < count; column += 1) {
                if (!qr.isDark(row, column)) continue;
                const x = column + quietZone;
                const y = row + quietZone;
                pieces.push(options.shape === "round"
                    ? `<circle cx="${x + 0.5}" cy="${y + 0.5}" r="0.43"/>`
                    : `<rect x="${x}" y="${y}" width="1" height="1"/>`);
            }
        }
        pieces.push("</g>");
        if (options.hasLogo) {
            pieces.push(`<circle cx="${side / 2}" cy="${side / 2}" r="${side * 0.1178}" fill="${options.background}"/>`);
            pieces.push(`<image href="${logoData}" x="${side * 0.405}" y="${side * 0.405}" width="${side * 0.19}" height="${side * 0.19}" preserveAspectRatio="xMidYMid slice" clip-path="inset(0 round ${side * 0.095}px)"/>`);
        }
        pieces.push("</svg>");
        return pieces.join("");
    }

    function renderQr(value) {
        try {
            const options = getOptions();
            const qr = qrcode(0, options.correction);
            qr.addData(value, "Byte");
            qr.make();
            drawQr(qr, options);
            latestQr = qr;
            latestUrl = value;
            result.hidden = false;
            document.getElementById("result-url").textContent = value;
            updateDownloadLabel();
            message.textContent = "";
            return true;
        } catch (error) {
            if (error instanceof Error && error.message.includes("code length overflow")) {
                message.textContent = "That link is too long to fit in a QR code. Try a shorter URL.";
            } else {
                console.error("Qfox could not generate the QR code.", error);
                message.textContent = "Could not generate that QR code. Check the URL and try again.";
            }
            result.hidden = true;
            latestQr = null;
            latestUrl = "";
            return false;
        }
    }

    function updateDownloadLabel() {
        const format = isAdvanced ? outputFormat.value : "png";
        downloadLabel.textContent = `Download ${format.toUpperCase()}`;
        document.getElementById("download-note").textContent = format === "svg"
            ? "A sharp, editable SVG. No watermark, no waiting."
            : format === "webp"
                ? "A compact, high-resolution WebP. No watermark, no waiting."
                : "Crisp, high-resolution PNG. No watermark, no waiting.";
    }

    function downloadBlob(blob, extension) {
        const link = document.createElement("a");
        const objectUrl = URL.createObjectURL(blob);
        link.href = objectUrl;
        link.download = `qfox-qr.${extension}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    }

    basicMode.addEventListener("click", () => setMode(false));
    advancedMode.addEventListener("click", () => setMode(true));
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        const value = contentInput.value.trim();
        let parsed;
        try {
            parsed = new URL(value);
        } catch {
            message.textContent = "Enter a complete URL, like https://example.com.";
            result.hidden = true;
            latestQr = null;
            latestUrl = "";
            contentInput.focus();
            return;
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            message.textContent = "For safety and compatibility, use a link that starts with http:// or https://.";
            result.hidden = true;
            latestQr = null;
            latestUrl = "";
            contentInput.focus();
            return;
        }
        renderQr(value);
    });

    logoFile.addEventListener("change", () => {
        const file = logoFile.files && logoFile.files[0];
        if (!file) return;
        if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
            message.textContent = "Choose a PNG, JPG, or WebP image.";
            logoFile.value = "";
            return;
        }
        const reader = new FileReader();
        reader.addEventListener("load", () => {
            if (typeof reader.result !== "string") {
                message.textContent = "The selected image could not be read.";
                return;
            }
            logoData = reader.result;
            logoPreview.addEventListener("load", () => {
                if (latestUrl) renderQr(latestUrl);
            }, { once: true });
            logoPreview.addEventListener("error", () => {
                logoData = "";
                logoFile.value = "";
                logoRow.hidden = true;
                message.textContent = "That file is not a valid image. Choose a PNG, JPG, or WebP.";
            }, { once: true });
            logoPreview.src = logoData;
            document.getElementById("logo-name").textContent = file.name;
            logoRow.hidden = false;
            message.textContent = "";
        });
        reader.addEventListener("error", () => {
            message.textContent = "The selected image could not be read.";
        });
        reader.readAsDataURL(file);
    });

    document.getElementById("remove-logo").addEventListener("click", () => {
        logoData = "";
        logoFile.value = "";
        logoPreview.removeAttribute("src");
        logoRow.hidden = true;
        if (latestUrl) renderQr(latestUrl);
    });

    for (const id of ["foreground-color", "background-color", "module-style", "error-correction"]) {
        document.getElementById(id).addEventListener("input", (event) => {
            if (id === "foreground-color") document.getElementById("foreground-value").textContent = event.target.value.toUpperCase();
            if (id === "background-color") document.getElementById("background-value").textContent = event.target.value.toUpperCase();
            if (latestUrl) renderQr(latestUrl);
        });
    }

    outputFormat.addEventListener("change", updateDownloadLabel);
    downloadButton.addEventListener("click", () => {
        if (!latestQr) return;
        const format = isAdvanced ? outputFormat.value : "png";
        const options = getOptions();
        if (format === "svg") {
            downloadBlob(new Blob([buildSvg(latestQr, options)], { type: "image/svg+xml;charset=utf-8" }), "svg");
            return;
        }
        const mimeType = format === "webp" ? "image/webp" : "image/png";
        canvas.toBlob((blob) => {
            if (!blob) {
                message.textContent = `Your browser could not create a ${format.toUpperCase()} image. Try PNG instead.`;
                return;
            }
            downloadBlob(blob, format);
        }, mimeType, 0.95);
    });
})();
