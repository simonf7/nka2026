#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const template = path.join(root, "template.html");
const content = path.join(root, "content");
const assets = path.join(root, "assets");
const dist = path.join(root, "dist");
const linkPattern = /^- \[([^\]]+)\]\(([^)]+)\)(?:\s+\|\s+icon=([a-z0-9-]+))?$/;
const divPattern = /<div\b[^>]*>|<\/div>/gi;

function fail(file, message) {
    return new Error(`${path.relative(root, file)}: ${message}`);
}

function parseMarkdown(file) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    if (lines[0]?.trim() !== "---") {
        throw fail(file, "expected YAML-style metadata between --- lines");
    }
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if (end < 0) {
        throw fail(file, "metadata block is not closed");
    }

    const metadata = {};
    for (const line of lines.slice(1, end)) {
        if (!line.trim()) continue;
        const separator = line.indexOf(":");
        const key = separator < 0 ? "" : line.slice(0, separator).trim();
        if (!/^[a-z][a-z0-9_]*$/.test(key)) {
            throw fail(file, `invalid metadata line: ${line}`);
        }
        if (Object.hasOwn(metadata, key)) {
            throw fail(file, `duplicate metadata key: ${key}`);
        }
        metadata[key] = line.slice(separator + 1).trim();
    }

    let title = "";
    let activeSection = null;
    const description = [];
    const sections = {};
    for (const line of lines.slice(end + 1)) {
        if (line.startsWith("# ")) {
            if (title) throw fail(file, "only one level-one heading is allowed");
            title = line.slice(2).trim();
        } else if (line.startsWith("## ")) {
            activeSection = line.slice(3).trim().toLowerCase();
            if (Object.hasOwn(sections, activeSection)) {
                throw fail(file, `duplicate section: ${activeSection}`);
            }
            sections[activeSection] = [];
        } else if (activeSection) {
            if (line.trim()) sections[activeSection].push(line.trim());
        } else if (line.trim()) {
            description.push(line.trim());
        }
    }
    if (!title) throw fail(file, "missing level-one heading");
    if (!description.length) throw fail(file, "missing description paragraph");
    return {
        metadata,
        title,
        sections: { description: [description.join(" ")], ...sections },
    };
}

function required(metadata, key, file) {
    const value = metadata[key]?.trim();
    if (!value) throw fail(file, `missing required metadata: ${key}`);
    return value;
}

function parseBullets(lines = [], file, section) {
    return lines.map((line) => {
        if (!line.startsWith("- ") || !line.slice(2).trim()) {
            throw fail(file, `expected '- item' in ${section} section`);
        }
        return line.slice(2).trim();
    });
}

function parseLinks(lines = [], file, section) {
    return lines.map((line) => {
        const match = line.match(linkPattern);
        if (!match) {
            throw fail(file, `expected '- [label](url) | icon=name' in ${section} section`);
        }
        return { label: match[1], url: match[2], icon: match[3] ?? "arrow-up-right" };
    });
}

function markdownFiles(directory) {
    return fs.readdirSync(directory)
        .filter((name) => name.endsWith(".md"))
        .sort()
        .map((name) => path.join(directory, name));
}

function cardMarkdownFiles(directory) {
    return markdownFiles(directory).filter((file) => path.basename(file) !== "intro.md");
}

function formatFileSize(bytes) {
    if (bytes === 0) return "0 KB";
    if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

function loadSectionIntro(directory) {
    const file = path.join(directory, "intro.md");
    const { metadata, title, sections } = parseMarkdown(file);
    return {
        badge: required(metadata, "badge", file),
        title,
        description: sections.description[0],
    };
}

function loadDocuments() {
    const directory = path.join(content, "documents");
    const seen = new Set();
    const documents = cardMarkdownFiles(directory).map((file) => {
        const { metadata, title, sections } = parseMarkdown(file);
        const id = required(metadata, "id", file);
        if (!/^[a-z0-9-]+$/.test(id)) {
            throw fail(file, "id must contain lowercase letters, digits, or hyphens");
        }
        if (seen.has(id)) throw fail(file, `duplicate document id: ${id}`);
        seen.add(id);

        const category = required(metadata, "category", file);
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(category)) {
            throw fail(file, "category must be a lowercase slug using letters, digits, or hyphens");
        }
        const sortOrder = metadata.sort_order === undefined
            ? Number.MAX_SAFE_INTEGER
            : Number(metadata.sort_order);
        if (!Number.isSafeInteger(sortOrder) || sortOrder < 1) {
            throw fail(file, "sort_order must be a positive integer");
        }
        const fileUrl = required(metadata, "file", file);
        const encodedFilePath = fileUrl.split(/[?#]/, 1)[0];
        let filePath;
        try {
            filePath = decodeURIComponent(encodedFilePath);
        } catch {
            throw fail(file, "file path contains invalid URL encoding");
        }
        if (/^[a-z][a-z0-9+.-]*:/i.test(fileUrl)
            || encodedFilePath.startsWith("/")
            || filePath.split("/").includes("..")) {
            throw fail(file, "file must be a relative path without '..'");
        }
        const localFile = path.resolve(root, filePath);
        const relativeFile = path.relative(root, localFile);
        if (relativeFile === ".." || relativeFile.startsWith(`..${path.sep}`) || path.isAbsolute(relativeFile)) {
            throw fail(file, "file must resolve inside the project directory");
        }
        let bytes = 0;
        let fileStats;
        try {
            fileStats = fs.statSync(localFile);
        } catch (error) {
            if (!["ENOENT", "ENOTDIR"].includes(error.code)) {
                throw fail(file, `could not inspect document file "${fileUrl}": ${error.message}`);
            }
            console.warn(`Warning: ${path.relative(root, file)} references missing file ${fileUrl}; size set to 0 KB`);
        }
        if (fileStats && !fileStats.isFile()) {
            throw fail(file, `document path is not a file: ${fileUrl}`);
        }
        if (fileStats) bytes = fileStats.size;
        const summary = parseBullets(sections.summary, file, "summary");
        if (!summary.length) throw fail(file, "summary section must contain at least one bullet");
        const hidden = (metadata.hidden_from_main_grid ?? "false").toLowerCase();
        if (!["true", "false"].includes(hidden)) {
            throw fail(file, "hidden_from_main_grid must be true or false");
        }
        return {
            sortOrder,
            id,
            title,
            category,
            type: path.extname(filePath).slice(1).toUpperCase() || "FILE",
            size: formatFileSize(bytes),
            updated: metadata.updated ?? "",
            fileUrl,
            description: sections.description[0],
            previewSummary: summary,
            hiddenFromMainGrid: hidden === "true",
        };
    });
    documents.sort((first, second) => first.sortOrder - second.sortOrder);
    const orderedDocuments = documents.map(({ sortOrder, ...document }) => document);
    if (!orderedDocuments.length) throw new Error(`${path.relative(root, directory)}: no Markdown files found`);
    return orderedDocuments;
}

function loadRefereeingCards() {
    const directory = path.join(content, "refereeing");
    const cards = cardMarkdownFiles(directory).map((file) => {
        const { metadata, title, sections } = parseMarkdown(file);
        const style = required(metadata, "style", file);
        if (!["checklist", "pathway", "resources"].includes(style)) {
            throw fail(file, `unsupported card style: ${style}`);
        }
        const icon = required(metadata, "icon", file);
        if (!/^[a-z0-9-]+$/.test(icon)) throw fail(file, "icon must contain lowercase letters, digits, or hyphens");
        return {
            id: path.basename(file, ".md"),
            title,
            description: sections.description[0],
            icon,
            accent: metadata.accent ?? "dark",
            style,
            points: parseBullets(sections.points, file, "points"),
            links: parseLinks(sections.links, file, "links"),
            documents: parseLinks(sections.documents, file, "documents"),
            file,
        };
    });
    if (!cards.length) throw new Error(`${path.relative(root, directory)}: no Markdown files found`);
    return cards;
}

function loadClubs() {
    const directory = path.join(content, "clubs");
    const intro = loadSectionIntro(directory);
    const cards = cardMarkdownFiles(directory).map((file) => {
        const { metadata, title, sections } = parseMarkdown(file);
        const logo = required(metadata, "logo", file);
        if (logo.startsWith("assets/")) {
            if (!/^assets\/[a-zA-Z0-9._/-]+$/.test(logo) || logo.split("/").includes("..")) {
                throw fail(file, "local club logos must be files inside assets/");
            }
            const logoPath = path.resolve(root, logo);
            const relativeLogoPath = path.relative(assets, logoPath);
            if (relativeLogoPath === ".." || relativeLogoPath.startsWith(`..${path.sep}`)
                || path.isAbsolute(relativeLogoPath)) {
                throw fail(file, "local club logos must be files inside assets/");
            }
            let logoStats;
            try {
                logoStats = fs.statSync(logoPath);
            } catch (error) {
                throw fail(file, `could not inspect club logo "${logo}": ${error.message}`);
            }
            if (!logoStats.isFile()) throw fail(file, `club logo path is not a file: ${logo}`);
        } else {
            let parsedLogo;
            try {
                parsedLogo = new URL(logo);
            } catch {
                throw fail(file, `invalid club logo URL: ${logo}`);
            }
            if (parsedLogo.protocol !== "https:") {
                throw fail(file, "club logo URLs must use https");
            }
        }

        const venue = required(metadata, "venue", file);
        const training = parseBullets(sections.training, file, "training");
        if (!training.length) throw fail(file, "training section must contain at least one bullet");
        const websites = parseLinks(sections.website, file, "website");
        if (websites.length > 1) throw fail(file, "website section can contain at most one link");
        const website = websites[0];
        if (website) {
            let parsedWebsite;
            try {
                parsedWebsite = new URL(website.url);
            } catch {
                throw fail(file, `invalid club website URL: ${website.url}`);
            }
            if (!["https:", "http:"].includes(parsedWebsite.protocol)) {
                throw fail(file, "club website URLs must use http or https");
            }
        }
        return {
            title,
            description: sections.description[0],
            logo,
            venue,
            training,
            website,
        };
    });
    if (!cards.length) throw new Error(`${path.relative(root, directory)}: no club cards found`);
    return { intro, cards };
}

function loadFixtures() {
    const directory = path.join(content, "fixtures");
    const introFile = path.join(directory, "intro.md");
    const { metadata, title, sections } = parseMarkdown(introFile);
    const cards = markdownFiles(directory)
        .filter((file) => file !== introFile)
        .map((file) => {
            const parsed = parseMarkdown(file);
            const accent = required(parsed.metadata, "accent", file);
            if (!["dark", "gold"].includes(accent)) {
                throw fail(file, "accent must be dark or gold");
            }
            const url = required(parsed.metadata, "url", file);
            let parsedUrl;
            try {
                parsedUrl = new URL(url);
            } catch {
                throw fail(file, `invalid fixture URL: ${url}`);
            }
            if (!["https:", "http:"].includes(parsedUrl.protocol)) {
                throw fail(file, "fixture URLs must use http or https");
            }
            return {
                title: parsed.title,
                description: parsed.sections.description[0],
                eyebrow: required(parsed.metadata, "eyebrow", file),
                button: required(parsed.metadata, "button", file),
                navLabel: parsed.metadata.nav_label ?? "",
                url,
                accent,
            };
        });
    if (!cards.length) throw new Error(`${path.relative(root, directory)}: no fixture cards found`);
    return {
        badge: required(metadata, "badge", introFile),
        provider: required(metadata, "provider", introFile),
        title,
        description: sections.description[0],
        cards,
    };
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
    })[character]);
}

function fixtureAccentClasses(accent) {
    if (accent === "dark") {
        return {
            border: "norfolkBlack-900",
            button: "bg-norfolkBlack-900 hover:bg-norfolkBlack-800 text-white",
            icon: "text-norfolkGold-400",
            headerDesktop: "bg-norfolkBlack-800 hover:bg-zinc-800 border border-norfolkGold-500/60 text-norfolkGold-400",
            headerMobile: "text-norfolkGold-400 bg-norfolkBlack-800/80 hover:bg-norfolkBlack-800",
        };
    }
    if (accent === "gold") {
        return {
            border: "norfolkGold-500",
            button: "bg-norfolkGold-500 hover:bg-norfolkGold-400 text-norfolkBlack-950",
            icon: "",
            headerDesktop: "bg-norfolkGold-500 hover:bg-norfolkGold-400 text-norfolkBlack-950",
            headerMobile: "text-norfolkBlack-950 bg-norfolkGold-500 hover:bg-norfolkGold-400",
        };
    }
    throw new Error(`Unsupported fixture accent: ${accent}`);
}

function renderFixtures(fixtures) {
    const output = [
        '<div class="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-zinc-100">',
        '<div class="flex items-start gap-4 sm:gap-5">',
        '<div class="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-norfolkBlack-900 border border-norfolkGold-500/40 flex items-center justify-center text-norfolkGold-400 shrink-0"><i data-lucide="calendar-days" class="w-6 h-6 sm:w-7 sm:h-7"></i></div>',
        '<div><div class="flex flex-wrap items-center gap-2 mb-1.5">',
        `<span class="text-[11px] font-display font-extrabold uppercase tracking-wider text-norfolkBlack-900 bg-norfolkGold-400/30 border border-norfolkGold-500/40 px-2.5 py-0.5 rounded">${escapeHtml(fixtures.badge)}</span>`,
        `<span class="text-xs text-zinc-500 font-medium">${escapeHtml(fixtures.provider)}</span>`,
        "</div>",
        `<h2 class="font-display font-extrabold text-xl sm:text-2xl uppercase tracking-tight text-norfolkBlack-900">${escapeHtml(fixtures.title)}</h2>`,
        `<p class="text-zinc-600 text-sm sm:text-base mt-1.5 max-w-3xl leading-relaxed">${escapeHtml(fixtures.description)}</p>`,
        "</div></div></div>",
        '<div class="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 pt-6">',
    ];
    for (const card of fixtures.cards) {
        const styles = fixtureAccentClasses(card.accent);
        output.push(
            `<div class="rounded-xl bg-surfaceWarm border border-zinc-200 border-l-4 border-l-${styles.border} p-5 sm:p-6 shadow-sm hover:shadow-md hover:border-zinc-300 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4"><div>`,
            `<span class="inline-block text-[11px] font-display font-extrabold uppercase tracking-wider text-norfolkGold-600 mb-1">${escapeHtml(card.eyebrow)}</span>`,
            `<h3 class="font-display font-black text-lg sm:text-xl uppercase tracking-tight text-norfolkBlack-900">${escapeHtml(card.title)}</h3>`,
            `<p class="text-xs sm:text-sm text-zinc-600 mt-1">${escapeHtml(card.description)}</p></div>`,
            `<a href="${escapeHtml(card.url)}" aria-label="Open ${escapeHtml(card.title)} fixtures and results" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center gap-2 ${styles.button} font-display font-extrabold uppercase tracking-wider text-xs px-5 py-3.5 rounded-lg shadow-sm transition-all shrink-0">`,
            `<span>${escapeHtml(card.button)}</span><i data-lucide="external-link" class="w-4 h-4${styles.icon ? ` ${styles.icon}` : ""}"></i></a></div>`,
        );
    }
    output.push("</div>");
    return output.join("\n");
}

function renderDocumentFilters(documents) {
    const categories = [...new Set(
        documents.filter((document) => !document.hiddenFromMainGrid)
            .map((document) => document.category),
    )].sort();
    const labels = {
        forms: "Forms",
        governance: "Governance & Welfare",
        rules: "League Rules",
    };
    const buttonClasses = "filter-btn px-3.5 py-2 rounded-lg text-xs font-display font-bold uppercase tracking-wider bg-white border border-zinc-300 text-zinc-700 hover:bg-zinc-100 transition-colors";
    const output = [
        '<button data-filter="all" class="filter-btn active px-3.5 py-2 rounded-lg text-xs font-display font-bold uppercase tracking-wider bg-norfolkBlack-900 text-norfolkGold-400 transition-colors">All Files</button>',
    ];
    for (const category of categories) {
        const label = Object.hasOwn(labels, category)
            ? labels[category]
            : category.replace(/-/g, " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
        output.push(
            `<button data-filter="${escapeHtml(category)}" class="${buttonClasses}">${escapeHtml(label)}</button>`,
        );
    }
    return output.join("\n");
}

function populateHeaderFixtureLinks(html, fixtures) {
    const headerCards = fixtures.cards.filter((card) => card.navLabel.trim());
    if (headerCards.length !== 2) {
        throw new Error("Exactly two fixture cards must define nav_label for the header links");
    }

    let output = html;
    for (const [index, card] of headerCards.entries()) {
        const styles = fixtureAccentClasses(card.accent);
        const values = {
            URL: card.url,
            NAV_LABEL: card.navLabel,
            TITLE: `${card.title} Fixtures`,
            DESKTOP_ACCENT_CLASSES: styles.headerDesktop,
            MOBILE_ACCENT_CLASSES: styles.headerMobile,
        };
        for (const [field, value] of Object.entries(values)) {
            const token = `{{FIXTURE_${index + 1}_${field}}}`;
            if (!output.includes(token)) {
                throw new Error(`Missing ${token} placeholder in template.html`);
            }
            output = output.replaceAll(token, escapeHtml(value));
        }
    }
    return output;
}

function populateSectionIntros(html, documentsIntro, clubsIntro, refereeingIntro) {
    const values = {
        "{{DOCUMENTS_INTRO_BADGE}}": documentsIntro.badge,
        "{{DOCUMENTS_INTRO_TITLE}}": documentsIntro.title,
        "{{DOCUMENTS_INTRO_DESCRIPTION}}": documentsIntro.description,
        "{{CLUBS_INTRO_BADGE}}": clubsIntro.badge,
        "{{CLUBS_INTRO_TITLE}}": clubsIntro.title,
        "{{CLUBS_INTRO_DESCRIPTION}}": clubsIntro.description,
        "{{REFEREEING_INTRO_BADGE}}": refereeingIntro.badge,
        "{{REFEREEING_INTRO_TITLE}}": refereeingIntro.title,
        "{{REFEREEING_INTRO_DESCRIPTION}}": refereeingIntro.description,
    };
    let output = html;
    for (const [token, value] of Object.entries(values)) {
        if (!output.includes(token)) {
            throw new Error(`Missing ${token} placeholder in template.html`);
        }
        output = output.replaceAll(token, escapeHtml(value));
    }
    return output;
}

function renderClubs(clubs) {
    const output = [];
    for (const club of clubs) {
        output.push(
            '<article class="bg-white rounded-xl border border-zinc-200 border-t-4 border-t-norfolkGold-500 p-5 sm:p-6 shadow-sm hover:shadow-md transition-shadow flex flex-col">',
            '<div class="flex items-center gap-4 mb-5">',
            `<img src="${escapeHtml(club.logo)}" alt="${escapeHtml(club.title)} logo" class="w-24 h-24 rounded-xl border-2 border-zinc-200 bg-white object-contain p-1 shrink-0" loading="lazy">`,
            `<div><h3 class="font-display font-black text-lg sm:text-xl uppercase tracking-tight text-norfolkBlack-900">${escapeHtml(club.title)}</h3>`,
            `<p class="text-xs text-zinc-500 mt-1">${escapeHtml(club.description)}</p></div>`,
            "</div>",
            '<div class="mb-5">',
            '<h4 class="text-[11px] font-display font-extrabold uppercase tracking-widest text-norfolkGold-600 mb-1.5">Training</h4>',
            `<p class="text-sm font-semibold text-zinc-800">${escapeHtml(club.venue)}</p>`,
            '<ul class="mt-2 space-y-1 text-sm text-zinc-600">',
        );
        for (const item of club.training) {
            output.push(`<li>${escapeHtml(item)}</li>`);
        }
        output.push("</ul></div>");
        if (club.website) {
            output.push(
                `<a href="${escapeHtml(club.website.url)}" target="_blank" rel="noopener noreferrer" class="mt-auto inline-flex items-center gap-2 text-xs font-display font-extrabold uppercase tracking-wider text-norfolkBlack-900 hover:text-norfolkGold-600 transition-colors">`,
                `<span>${escapeHtml(club.website.label)}</span><i data-lucide="external-link" class="w-4 h-4"></i></a>`,
            );
        }
        output.push("</article>");
    }
    return output.join("\n");
}

function renderRefereeing(cards, documents) {
    const documentsById = new Map(documents.map((document) => [document.id, document]));
    const output = ['<div class="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">'];
    for (const card of cards) {
        if (!["dark", "gold"].includes(card.accent)) {
            throw fail(card.file, "accent must be dark or gold");
        }
        const topBorder = card.accent === "dark" ? "norfolkBlack-900" : "norfolkGold-500";
        const iconBox = card.accent === "dark"
            ? "bg-norfolkBlack-900 text-norfolkGold-400"
            : "bg-norfolkGold-500 text-norfolkBlack-950";
        output.push(
            `<div class="bg-white rounded-xl border border-zinc-200 border-t-4 border-t-${topBorder} p-6 sm:p-7 shadow-sm hover:shadow-md hover:border-zinc-300 transition-all flex flex-col justify-between"><div>`,
            `<div class="w-11 h-11 rounded-lg ${iconBox} flex items-center justify-center mb-5"><i data-lucide="${escapeHtml(card.icon)}" class="w-5 h-5"></i></div>`,
            `<h3 class="font-display font-extrabold text-lg uppercase tracking-tight text-norfolkBlack-900 mb-2">${escapeHtml(card.title)}</h3>`,
            `<p class="text-zinc-600 text-sm leading-relaxed mb-4">${escapeHtml(card.description)}</p>`,
        );

        if (card.points.length && card.style === "checklist") {
            output.push('<ul class="space-y-2 text-xs text-zinc-700 border-t border-zinc-100 pt-4">');
            for (const point of card.points) {
                output.push(
                    '<li class="flex items-start gap-2"><i data-lucide="check-circle-2" class="w-4 h-4 mt-0.5 text-norfolkGold-600 shrink-0"></i>'
                    + `<span>${escapeHtml(point)}</span></li>`,
                );
            }
            output.push("</ul>");
        } else if (card.points.length && card.style === "pathway") {
            output.push(
                '<div class="bg-surfaceWarm rounded-lg p-3.5 border border-zinc-200 text-xs text-zinc-700 space-y-1.5">'
                + '<p class="font-display font-bold uppercase tracking-wider text-norfolkBlack-900">Pathway Overview:</p>',
            );
            card.points.forEach((point, index) => output.push(
                `<p class="flex gap-1.5"><span class="w-5 shrink-0 text-left">${index + 1}.</span> <span>${escapeHtml(point)}</span></p>`,
            ));
            output.push("</div>");
        } else if (card.points.length) {
            throw fail(card.file, "resources cards cannot have points");
        }

        if (card.links.length) {
            output.push('<div class="mt-4 pt-3 border-t border-zinc-100">');
            for (const link of card.links) {
                let parsed;
                try {
                    parsed = new URL(link.url);
                } catch {
                    throw fail(card.file, `invalid external link: ${link.url}`);
                }
                if (!["https:", "http:"].includes(parsed.protocol)) {
                    throw fail(card.file, "links must use http or https");
                }
                output.push(
                    `<a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 text-xs font-display font-extrabold uppercase tracking-wider text-norfolkBlack-900 hover:text-norfolkGold-600 transition-colors">`
                    + `<span>${escapeHtml(link.label)}</span><i data-lucide="${escapeHtml(link.icon)}" class="w-4 h-4"></i></a>`,
                );
            }
            output.push("</div>");
        }

        if (card.documents.length) {
            output.push(`<div class="${card.links.length ? "mt-3 " : ""}space-y-2.5">`);
            for (const link of card.documents) {
                const match = link.url.match(/^doc:([a-z0-9-]+)$/);
                if (!match || !documentsById.has(match[1])) {
                    throw fail(card.file, `unknown document reference: ${link.url}`);
                }
                output.push(
                    `<button onclick="previewDoc('${match[1]}')" class="w-full flex items-center justify-between p-3 rounded-lg bg-surfaceWarm hover:bg-amber-50/70 border border-zinc-200 text-left transition-colors group">`
                    + `<div class="flex items-center gap-2.5"><i data-lucide="${escapeHtml(link.icon)}" class="w-4 h-4 text-norfolkBlack-900"></i>`
                    + `<span class="text-xs font-semibold text-norfolkBlack-900">${escapeHtml(link.label)}</span></div>`
                    + '<span class="text-[11px] font-display font-bold text-zinc-500 group-hover:text-norfolkBlack-900">PDF &rarr;</span></button>',
                );
            }
            output.push("</div>");
        }
        output.push("</div></div>");
    }
    output.push("</div>");
    return output.join("\n");
}

function matchingDivEnd(text, start) {
    divPattern.lastIndex = start;
    let depth = 0;
    let match;
    while ((match = divPattern.exec(text)) !== null) {
        if (match[0].toLowerCase().startsWith("</")) {
            depth -= 1;
            if (depth === 0) return match.index + match[0].length;
        } else {
            depth += 1;
        }
    }
    throw new Error("Could not find the end of the refereeing card grid");
}

function build() {
    if (!fs.existsSync(template)) throw new Error(`Missing website template: ${template}`);
    const documents = loadDocuments();
    const documentsIntro = loadSectionIntro(path.join(content, "documents"));
    const clubs = loadClubs();
    const cards = loadRefereeingCards();
    const refereeingIntro = loadSectionIntro(path.join(content, "refereeing"));
    const fixtures = loadFixtures();
    const sourceHtml = fs.readFileSync(template, "utf8");

    const dataStart = sourceHtml.indexOf("        const documentsData = [");
    const dataEnd = sourceHtml.indexOf("        const gridEl =", dataStart);
    if (dataStart < 0 || dataEnd < 0) {
        throw new Error("Could not locate the documents data block in template.html");
    }
    const encodedDocuments = JSON.stringify(documents, null, 12).replaceAll("</", "<\\/");
    let outputHtml = sourceHtml.slice(0, dataStart)
        + `        const documentsData = ${encodedDocuments};\n\n`
        + sourceHtml.slice(dataEnd);
    outputHtml = populateHeaderFixtureLinks(outputHtml, fixtures);
    outputHtml = populateSectionIntros(outputHtml, documentsIntro, clubs.intro, refereeingIntro);
    const clubCardsPlaceholder = "{{CLUB_CARDS}}";
    if (!outputHtml.includes(clubCardsPlaceholder)) {
        throw new Error("Missing club cards placeholder in template.html");
    }
    outputHtml = outputHtml.replace(clubCardsPlaceholder, renderClubs(clubs.cards));
    const documentFiltersPlaceholder = "{{DOCUMENT_FILTERS}}";
    if (!outputHtml.includes(documentFiltersPlaceholder)) {
        throw new Error("Missing document filter placeholder in template.html");
    }
    outputHtml = outputHtml.replace(
        documentFiltersPlaceholder,
        renderDocumentFilters(documents),
    );

    const fixturesMarker = "<!-- Fixtures Callout Banner -->";
    const fixturesAt = outputHtml.indexOf(fixturesMarker);
    const fixturesStart = outputHtml.indexOf(
        '<div class="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-zinc-100">',
        fixturesAt,
    );
    const fixturesCardsMarker = "<!-- Dedicated League 1 & League 2 Cards -->";
    const fixturesCardsMarkerAt = outputHtml.indexOf(fixturesCardsMarker, fixturesStart);
    const fixturesGridStart = outputHtml.indexOf(
        '<div class="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 pt-6">',
        fixturesStart,
    );
    const documentsSectionMarker = "<!-- Main Content Container -->";
    if (fixturesAt < 0 || fixturesStart < 0 || fixturesGridStart < 0
        || fixturesCardsMarkerAt < fixturesStart || fixturesCardsMarkerAt > fixturesGridStart
        || outputHtml.indexOf(documentsSectionMarker, fixturesGridStart) < 0) {
        throw new Error("Could not locate the fixtures card in template.html");
    }
    const fixturesEnd = matchingDivEnd(outputHtml, fixturesGridStart);
    outputHtml = outputHtml.slice(0, fixturesStart)
        + renderFixtures(fixtures)
        + outputHtml.slice(fixturesEnd);

    const cardMarker = "<!-- Top 3 Pillars of Refereeing -->";
    const markerAt = outputHtml.indexOf(cardMarker);
    const gridStart = outputHtml.indexOf(
        '<div class="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">',
        markerAt,
    );
    const contactMarker = "<!-- Refereeing Officer Contact Banner";
    if (markerAt < 0 || gridStart < 0 || outputHtml.indexOf(contactMarker, gridStart) < 0) {
        throw new Error("Could not locate the refereeing card grid in template.html");
    }
    const gridEnd = matchingDivEnd(outputHtml, gridStart);
    outputHtml = outputHtml.slice(0, gridStart)
        + renderRefereeing(cards, documents)
        + outputHtml.slice(gridEnd);

    outputHtml = outputHtml.replace(
        "        function renderDocuments(filter = 'all') {",
        "        function escapeHtml(value) {\n"
        + "            const element = document.createElement('span');\n"
        + "            element.textContent = String(value);\n"
        + "            return element.innerHTML;\n"
        + "        }\n\n"
        + "        function renderDocuments(filter = 'all') {",
    );
    for (const [raw, escaped] of [
        ["${doc.type}", "${escapeHtml(doc.type)}"],
        ["${doc.updated}", "${escapeHtml(doc.updated)}"],
        ["${doc.title}", "${escapeHtml(doc.title)}"],
        ["${doc.description}", "${escapeHtml(doc.description)}"],
        ["${doc.size}", "${escapeHtml(doc.size)}"],
        ["${item}", "${escapeHtml(item)}"],
    ]) {
        outputHtml = outputHtml.replaceAll(raw, escaped);
    }

    fs.mkdirSync(dist, { recursive: true });
    fs.writeFileSync(path.join(dist, "index.html"), outputHtml, "utf8");
    fs.cpSync(assets, path.join(dist, "assets"), { recursive: true });
    console.log(`Built dist/index.html (${documents.length} documents, ${clubs.cards.length} clubs, ${cards.length} refereeing cards)`);
}

try {
    build();
} catch (error) {
    console.error(`Build failed: ${error.message}`);
    process.exitCode = 1;
}
