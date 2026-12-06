// ---------- SUPABASE VERBINDUNG ----------

const SUPABASE_URL = "https://dzjcfmzbeqogjbmoedvq.supabase.co";
const SUPABASE_KEY = "sb_publishable_s0dSPNI6KYYKv1nIgy0YFw_Fz8Gzqhy";

const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// Wurde die Seite über den Link aus der "Passwort vergessen"-Mail geöffnet?
let passwortWiederherstellung = /[#&?]type=recovery/.test(location.hash + location.search);

supabaseClient.auth.onAuthStateChange(function (ereignis) {
    if (ereignis === "PASSWORD_RECOVERY") {
        passwortWiederherstellung = true;
        neuesPasswortFormularZeigen();
    }
});

let aktuelleUserId = null;
let aktuelleKasseId = null;
let aktuellerSchuelerFilter = "alle";

// ---------- GASTMODUS (Daten nur auf diesem Gerät) ----------

const GAST_SCHLUESSEL = "klassenkasse_gastmodus";
const LOKAL_SCHLUESSEL = "klassenkasse_lokale_daten_v1";
const LOKALE_USER_ID = "lokal";

let gastModus = false;
try {
    gastModus = localStorage.getItem(GAST_SCHLUESSEL) === "1";
} catch (fehler) {
    gastModus = false;
}

function datenbank() {
    return gastModus ? lokaleDatenbank : supabaseClient;
}

function lokaleDatenLesen() {
    const leer = { kassen: [], schueler: [], ausgaben: [], fahrten: [], fahrt_buchungen: [], aktivitaeten: [], belege: [] };
    try {
        const daten = JSON.parse(localStorage.getItem(LOKAL_SCHLUESSEL));
        if (daten && Array.isArray(daten.kassen) && Array.isArray(daten.schueler) && Array.isArray(daten.ausgaben)) {
            ["fahrten", "fahrt_buchungen", "aktivitaeten", "belege"].forEach(function (tabelle) {
                if (!Array.isArray(daten[tabelle])) daten[tabelle] = [];
            });
            return daten;
        }
    } catch (fehler) {
        console.error("Lokale Daten konnten nicht gelesen werden:", fehler);
    }
    return leer;
}

function lokaleDatenSchreiben(daten) {
    localStorage.setItem(LOKAL_SCHLUESSEL, JSON.stringify(daten));
}

function lokaleId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "lokal-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}

// Nachbau der Supabase-Abfragen (select, insert, update, delete, eq, order, single, maybeSingle)
function LokaleAbfrage(tabelle) {
    this.tabelle = tabelle;
    this.aktion = "select";
    this.werte = null;
    this.filter = [];
    this.sortierung = null;
    this.einzeln = null;
    this.zeilenZurueck = false;
}

LokaleAbfrage.prototype.select = function () {
    if (this.aktion === "insert" || this.aktion === "update") this.zeilenZurueck = true;
    return this;
};
LokaleAbfrage.prototype.insert = function (werte) { this.aktion = "insert"; this.werte = werte; return this; };
LokaleAbfrage.prototype.update = function (werte) { this.aktion = "update"; this.werte = werte; return this; };
LokaleAbfrage.prototype.delete = function () { this.aktion = "delete"; return this; };
LokaleAbfrage.prototype.eq = function (spalte, wert) { this.filter.push([spalte, wert]); return this; };
LokaleAbfrage.prototype.order = function (spalte, optionen) {
    this.sortierung = { spalte: spalte, aufsteigend: !(optionen && optionen.ascending === false) };
    return this;
};
LokaleAbfrage.prototype.single = function () { this.einzeln = "single"; return this; };
LokaleAbfrage.prototype.maybeSingle = function () { this.einzeln = "maybe"; return this; };
LokaleAbfrage.prototype.then = function (erfolg, fehler) {
    return Promise.resolve(this.ausfuehren()).then(erfolg, fehler);
};

LokaleAbfrage.prototype.ausfuehren = function () {
    const daten = lokaleDatenLesen();
    const zeilen = daten[this.tabelle];
    if (!zeilen) return { data: null, error: { message: "Unbekannte Tabelle: " + this.tabelle } };

    const filter = this.filter;
    function passt(zeile) {
        return filter.every(function (f) { return String(zeile[f[0]]) === String(f[1]); });
    }
    function zahlenKorrigieren(objekt) {
        if (objekt && "betrag" in objekt) objekt.betrag = Number(objekt.betrag);
        return objekt;
    }

    let ergebnis = [];
    try {
        if (this.aktion === "insert") {
            const liste = Array.isArray(this.werte) ? this.werte : [this.werte];
            const jetzt = new Date().toISOString();
            ergebnis = liste.map(function (wert) {
                return zahlenKorrigieren(Object.assign({}, wert, {
                    id: lokaleId(),
                    user_id: LOKALE_USER_ID,
                    created_at: jetzt
                }));
            });
            ergebnis.forEach(function (zeile) { zeilen.push(zeile); });
            lokaleDatenSchreiben(daten);
        } else if (this.aktion === "update") {
            const neueWerte = zahlenKorrigieren(Object.assign({}, this.werte));
            zeilen.forEach(function (zeile) {
                if (passt(zeile)) {
                    Object.assign(zeile, neueWerte);
                    ergebnis.push(zeile);
                }
            });
            lokaleDatenSchreiben(daten);
        } else if (this.aktion === "delete") {
            const geloescht = zeilen.filter(passt);
            daten[this.tabelle] = zeilen.filter(function (zeile) { return !passt(zeile); });
            if (this.tabelle === "kassen") {
                const ids = geloescht.map(function (k) { return k.id; });
                daten.schueler = daten.schueler.filter(function (z) { return ids.indexOf(z.kasse_id) === -1; });
                daten.ausgaben = daten.ausgaben.filter(function (z) { return ids.indexOf(z.kasse_id) === -1; });
                ["fahrten", "fahrt_buchungen", "aktivitaeten", "belege"].forEach(function (tabelle) {
                    daten[tabelle] = (daten[tabelle] || []).filter(function (z) { return ids.indexOf(z.kasse_id) === -1; });
                });
            }
            lokaleDatenSchreiben(daten);
            ergebnis = geloescht;
        } else {
            ergebnis = zeilen.filter(passt).map(function (zeile) { return Object.assign({}, zeile); });
            if (this.sortierung) {
                const spalte = this.sortierung.spalte;
                const richtung = this.sortierung.aufsteigend ? 1 : -1;
                ergebnis.sort(function (a, b) {
                    if (a[spalte] === b[spalte]) return 0;
                    return (a[spalte] > b[spalte] ? 1 : -1) * richtung;
                });
            }
        }
    } catch (fehler) {
        console.error("Lokaler Speicher nicht verfügbar:", fehler);
        return { data: null, error: { message: "Der lokale Speicher ist voll oder gesperrt." } };
    }

    const liefertDaten = this.aktion === "select" || this.zeilenZurueck;
    if (!liefertDaten) return { data: null, error: null };
    if (this.einzeln === "single") {
        return ergebnis.length === 1
            ? { data: ergebnis[0], error: null }
            : { data: null, error: { message: "Eintrag nicht gefunden." } };
    }
    if (this.einzeln === "maybe") return { data: ergebnis[0] || null, error: null };
    return { data: ergebnis, error: null };
};

const lokaleDatenbank = {
    from: function (tabelle) { return new LokaleAbfrage(tabelle); }
};

function gastModusStarten() {
    try {
        localStorage.setItem(GAST_SCHLUESSEL, "1");
    } catch (fehler) {
        authMeldungSetzen("authFehler", "Dein Browser erlaubt kein lokales Speichern. Bitte melde dich mit einem Konto an.", true);
        return;
    }
    gastModus = true;
    document.body.classList.add("gast-modus");
    aktuelleUserId = LOKALE_USER_ID;
    bereichZeigen("kassenBereich");
    kontoBereichVorbereiten();
    kassenLaden();
}

function gastModusBeenden() {
    // Die lokalen Daten bleiben auf dem Gerät erhalten.
    try { localStorage.removeItem(GAST_SCHLUESSEL); } catch (fehler) { /* ignorieren */ }
    sessionStorage.removeItem("aktuelleKlassenkasseId");
    location.reload();
}

// ---------- NEUE FUNKTIONEN: AKTIVITÄTEN, BELEGE & KLASSENFAHRTEN ----------
const BELEG_BUCKET = "klassenkasse-belege";
const MAX_BELEG_GROESSE = 3 * 1024 * 1024;

function datumZeitAnzeigen(wert) {
    const datum = new Date(wert || Date.now());
    return new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" }).format(datum);
}

async function aktivitaetProtokollieren(aktion, details) {
    if (!aktuelleKasseId || !aktuelleUserId) return;
    const { error } = await datenbank().from("aktivitaeten").insert({
        user_id: aktuelleUserId, kasse_id: aktuelleKasseId,
        aktion: String(aktion).slice(0, 80), details: String(details || "").slice(0, 500)
    });
    if (error) console.warn("Aktivität konnte nicht protokolliert werden:", error.message);
    if (document.getElementById("aktivitaetenListe")) await aktivitaetenLaden();
}

async function aktivitaetenLaden() {
    const liste = document.getElementById("aktivitaetenListe");
    if (!liste || !aktuelleKasseId) return;
    liste.replaceChildren();
    const { data, error } = await datenbank().from("aktivitaeten").select("*")
        .eq("kasse_id", aktuelleKasseId).order("created_at", { ascending: false });
    if (error) { liste.textContent = "Das Aktivitätsprotokoll konnte nicht geladen werden."; console.error(error); return; }
    if (!data || !data.length) { liste.textContent = "Noch keine Aktivitäten vorhanden."; return; }
    data.slice(0, 100).forEach(function (eintrag) {
        const li = document.createElement("li");
        const titel = document.createElement("strong"); titel.textContent = eintrag.aktion || "Änderung";
        const details = document.createElement("span"); details.textContent = eintrag.details || "";
        const zeit = document.createElement("time"); zeit.dateTime = eintrag.created_at || ""; zeit.textContent = datumZeitAnzeigen(eintrag.created_at);
        li.append(titel, details, zeit); liste.appendChild(li);
    });
}

function lokaleBelegDatenbankOeffnen() {
    return new Promise(function (resolve, reject) {
        const request = indexedDB.open("klassenkasse_belege_v1", 1);
        request.onupgradeneeded = function () {
            if (!request.result.objectStoreNames.contains("dateien")) request.result.createObjectStore("dateien", { keyPath: "id" });
        };
        request.onsuccess = function () { resolve(request.result); };
        request.onerror = function () { reject(request.error || new Error("Lokaler Dateispeicher nicht verfügbar.")); };
    });
}

async function lokaleBelegDateiSpeichern(datei) {
    const db = await lokaleBelegDatenbankOeffnen();
    const id = lokaleId();
    await new Promise(function (resolve, reject) {
        const tx = db.transaction("dateien", "readwrite");
        tx.objectStore("dateien").put({ id: id, datei: datei, name: datei.name, type: datei.type });
        tx.oncomplete = resolve; tx.onerror = function () { reject(tx.error); };
    });
    db.close();
    return id;
}

async function lokaleBelegDateiLaden(id) {
    const db = await lokaleBelegDatenbankOeffnen();
    const datei = await new Promise(function (resolve, reject) {
        const request = db.transaction("dateien", "readonly").objectStore("dateien").get(id);
        request.onsuccess = function () { resolve(request.result && request.result.datei); };
        request.onerror = function () { reject(request.error); };
    });
    db.close();
    return datei || null;
}

async function lokaleBelegDateiLoeschen(id) {
    if (!id) return;
    const db = await lokaleBelegDatenbankOeffnen();
    await new Promise(function (resolve, reject) {
        const tx = db.transaction("dateien", "readwrite");
        tx.objectStore("dateien").delete(id);
        tx.oncomplete = resolve; tx.onerror = function () { reject(tx.error); };
    });
    db.close();
}

async function belegDateiWaehlen(ausgabeId, zweck, input) {
    const datei = input.files && input.files[0];
    if (!datei) return;
    input.value = "";
    const erlaubt = datei.type === "application/pdf" || ["image/jpeg", "image/png", "image/webp"].includes(datei.type);
    if (!erlaubt) { alert("Bitte wähle ein PDF, JPG, PNG oder WebP-Bild aus."); return; }
    if (datei.size > MAX_BELEG_GROESSE) { alert("Der Beleg darf höchstens 3 MB groß sein."); return; }
    const button = input.parentElement.querySelector("button");
    if (button) { button.disabled = true; button.textContent = "Wird gespeichert …"; }
    try {
        let speicherPfad = null, lokaleDateiId = null;
        if (gastModus) {
            lokaleDateiId = await lokaleBelegDateiSpeichern(datei);
        } else {
            const endung = (datei.name.split(".").pop() || "datei").toLowerCase().replace(/[^a-z0-9]/g, "");
            speicherPfad = aktuelleUserId + "/" + aktuelleKasseId + "/" + ausgabeId + "/" + crypto.randomUUID() + "." + endung;
            const { error: uploadFehler } = await supabaseClient.storage.from(BELEG_BUCKET).upload(speicherPfad, datei, { contentType: datei.type, upsert: false });
            if (uploadFehler) throw uploadFehler;
        }
        const { data, error } = await datenbank().from("belege").insert({
            user_id: aktuelleUserId, kasse_id: aktuelleKasseId, ausgabe_id: ausgabeId,
            dateiname: datei.name, mime_type: datei.type, groesse: datei.size,
            storage_pfad: speicherPfad, lokal_datei_id: lokaleDateiId
        }).select().single();
        if (error) {
            if (speicherPfad) await supabaseClient.storage.from(BELEG_BUCKET).remove([speicherPfad]);
            if (lokaleDateiId) await lokaleBelegDateiLoeschen(lokaleDateiId);
            throw error;
        }
        await aktivitaetProtokollieren("Beleg hinzugefügt", datei.name + " zu „" + zweck + "“");
        await belegeFuerAusgabeLaden(ausgabeId, input.parentElement.querySelector(".beleg-liste"));
    } catch (fehler) {
        console.error("Beleg konnte nicht gespeichert werden:", fehler);
        alert("Der Beleg konnte nicht gespeichert werden. Prüfe, ob du das SQL-Setup ausgeführt hast und der Dateityp unterstützt wird.\n\n" + (fehler.message || ""));
    } finally {
        if (button) { button.disabled = false; button.textContent = "＋ Beleg"; }
    }
}

async function belegeFuerAusgabeLaden(ausgabeId, host) {
    if (!host) return;
    host.replaceChildren();
    const { data, error } = await datenbank().from("belege").select("*").eq("ausgabe_id", ausgabeId).order("created_at", { ascending: true });
    if (error) { host.textContent = "Belege konnten nicht geladen werden."; console.error(error); return; }
    (data || []).forEach(function (beleg) {
        const zeile = document.createElement("div"); zeile.className = "beleg-zeile";
        const link = document.createElement("a"); link.textContent = "📎 " + beleg.dateiname; link.target = "_blank"; link.rel = "noopener";
        if (gastModus) {
            link.href = "#";
            link.onclick = async function (event) {
                event.preventDefault();
                try {
                    const datei = await lokaleBelegDateiLaden(beleg.lokal_datei_id);
                    if (!datei) { alert("Die lokale Belegdatei wurde nicht gefunden."); return; }
                    const url = URL.createObjectURL(datei);
                    window.open(url, "_blank", "noopener");
                    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
                } catch (fehler) { alert("Der lokale Beleg kann nicht geöffnet werden."); }
            };
        } else {
            // Bucket ist privat: kurzlebigen Download-Link erstellen.
            link.href = "#";
            link.onclick = async function (event) {
                event.preventDefault();
                const { data: signed, error: signedError } = await supabaseClient.storage.from(BELEG_BUCKET).createSignedUrl(beleg.storage_pfad, 60);
                if (signedError) { alert("Beleg kann gerade nicht geöffnet werden."); return; }
                window.open(signed.signedUrl, "_blank", "noopener");
            };
        }
        const loeschen = document.createElement("button"); loeschen.type = "button"; loeschen.className = "beleg-loeschen"; loeschen.textContent = "Entfernen";
        loeschen.onclick = async function () {
            if (!confirm("Beleg „" + beleg.dateiname + "“ wirklich entfernen?")) return;
            if (!gastModus && beleg.storage_pfad) {
                const { error: storageError } = await supabaseClient.storage.from(BELEG_BUCKET).remove([beleg.storage_pfad]);
                if (storageError) { alert("Datei konnte nicht aus dem Speicher entfernt werden."); return; }
            }
            if (gastModus && beleg.lokal_datei_id) await lokaleBelegDateiLoeschen(beleg.lokal_datei_id);
            const { error: deleteError } = await datenbank().from("belege").delete().eq("id", beleg.id);
            if (deleteError) { alert("Beleg konnte nicht entfernt werden."); return; }
            await aktivitaetProtokollieren("Beleg entfernt", beleg.dateiname);
            await belegeFuerAusgabeLaden(ausgabeId, host);
        };
        zeile.append(link, loeschen); host.appendChild(zeile);
    });
    if (!data || !data.length) host.textContent = "Noch keine Belege angehängt.";
}

async function klassenfahrtenLaden() {
    const host = document.getElementById("fahrtenListe");
    if (!host || !aktuelleKasseId) return;
    host.replaceChildren();
    const { data, error } = await datenbank().from("fahrten").select("*").eq("kasse_id", aktuelleKasseId).order("created_at", { ascending: false });
    if (error) { host.textContent = "Klassenfahrten konnten nicht geladen werden."; console.error(error); return; }
    if (!data || !data.length) { host.textContent = "Noch keine Klassenfahrten angelegt."; return; }
    for (const fahrt of data) {
        const karte = document.createElement("article"); karte.className = "fahrt-karte";
        const titel = document.createElement("h3"); titel.textContent = fahrt.name;
        const beschreibung = document.createElement("p"); beschreibung.textContent = fahrt.beschreibung || "";
        const budget = document.createElement("p"); budget.className = "fahrt-budget"; budget.textContent = "Budget: " + geldAnzeigen(fahrt.budget) + " €";
        const buchungenHost = document.createElement("div"); buchungenHost.className = "fahrt-buchungen";
        const buchungen = await datenbank().from("fahrt_buchungen").select("*").eq("fahrt_id", fahrt.id).order("created_at", { ascending: true });
        let einnahmen = 0, ausgaben = 0;
        (buchungen.data || []).forEach(function (b) { if (b.typ === "einnahme") einnahmen += Number(b.betrag); else ausgaben += Number(b.betrag); });
        const restbudget = Number(fahrt.budget) - ausgaben;
        const summen = document.createElement("p"); summen.textContent = "Einnahmen: " + geldAnzeigen(einnahmen) + " € · Ausgaben: " + geldAnzeigen(ausgaben) + " € · Übriges Budget: " + geldAnzeigen(restbudget) + " €";
        const buchungsListe = document.createElement("ul");
        (buchungen.data || []).forEach(function (b) { const li = document.createElement("li"); li.textContent = (b.typ === "einnahme" ? "+ " : "− ") + b.titel + " · " + geldAnzeigen(b.betrag) + " €"; buchungsListe.appendChild(li); });
        const form = document.createElement("form"); form.className = "fahrt-buchung-form";
        form.innerHTML = '<select name="typ" aria-label="Art"><option value="einnahme">Einnahme</option><option value="ausgabe">Ausgabe</option></select><input name="titel" maxlength="100" placeholder="Beschreibung" required><input name="betrag" type="number" min="0.01" step="0.01" placeholder="Betrag €" required><button type="submit">Buchen</button>';
        form.onsubmit = async function (event) {
            event.preventDefault(); const fd = new FormData(form); const betrag = Number(fd.get("betrag")); const titelText = String(fd.get("titel")).trim();
            if (!titelText || !Number.isFinite(betrag) || betrag <= 0) return;
            const { error: buchungsFehler } = await datenbank().from("fahrt_buchungen").insert({ user_id: aktuelleUserId, kasse_id: aktuelleKasseId, fahrt_id: fahrt.id, typ: fd.get("typ"), titel: titelText, betrag: betrag });
            if (buchungsFehler) { alert("Buchung konnte nicht gespeichert werden."); console.error(buchungsFehler); return; }
            await aktivitaetProtokollieren("Klassenfahrt gebucht", fahrt.name + ": " + titelText + " (" + geldAnzeigen(betrag) + " €)");
            await klassenfahrtenLaden();
        };
        const loeschen = document.createElement("button"); loeschen.type = "button"; loeschen.className = "fahrt-loeschen"; loeschen.textContent = "Fahrt löschen";
        loeschen.onclick = async function () {
            if (!confirm("Klassenfahrt „" + fahrt.name + "“ und alle zugehörigen Buchungen löschen?")) return;
            const { error: e1 } = await datenbank().from("fahrt_buchungen").delete().eq("fahrt_id", fahrt.id);
            if (e1) { alert("Buchungen konnten nicht gelöscht werden."); return; }
            const { error: e2 } = await datenbank().from("fahrten").delete().eq("id", fahrt.id);
            if (e2) { alert("Fahrt konnte nicht gelöscht werden."); return; }
            await aktivitaetProtokollieren("Klassenfahrt gelöscht", fahrt.name); await klassenfahrtenLaden();
        };
        buchungenHost.append(buchungsListe, form, summen, loeschen);
        karte.append(titel, beschreibung, budget, buchungenHost); host.appendChild(karte);
    }
}

async function klassenfahrtErstellen(event) {
    event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form);
    const name = String(fd.get("name") || "").trim(); const budget = Number(fd.get("budget"));
    if (!name || !Number.isFinite(budget) || budget < 0) { alert("Bitte Name und gültiges Budget eingeben."); return; }
    const { error } = await datenbank().from("fahrten").insert({ user_id: aktuelleUserId, kasse_id: aktuelleKasseId, name: name, beschreibung: String(fd.get("beschreibung") || "").trim(), budget: budget });
    if (error) { alert("Klassenfahrt konnte nicht angelegt werden. Prüfe das SQL-Setup."); console.error(error); return; }
    form.reset(); await aktivitaetProtokollieren("Klassenfahrt erstellt", name); await klassenfahrtenLaden();
}

const supportKategorien = {
    frage: "Frage",
    bug: "Fehler oder Bug",
    verbesserung: "Verbesserungsvorschlag"
};

async function supportNachrichtSenden(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const meldung = form.querySelector(".support-meldung");
    const button = form.querySelector('button[type="submit"]');
    const category = form.querySelector('[name="category"]').value;
    const message = form.querySelector('[name="message"]').value.trim();

    if (message.length < 5) {
        meldung.textContent = "Bitte schreibe eine etwas genauere Nachricht.";
        meldung.classList.add("meldung-fehler");
        return;
    }

    button.disabled = true;
    meldung.textContent = "Nachricht wird gesendet …";
    meldung.classList.remove("meldung-fehler");
    const { data, error } = await supabaseClient.functions.invoke("account-management", {
        body: { action: "submit-support", category: category, message: message }
    });

    button.disabled = false;
    if (error || !data || !data.ok) {
        let fehlerText = data && data.message ? data.message : "";
        if (error) {
            console.error("Support-Nachricht konnte nicht gesendet werden:", error);
            const antwort = error.context;
            if (antwort && typeof antwort.clone === "function") {
                try {
                    const fehlerAntwort = await antwort.clone().json();
                    if (fehlerAntwort && fehlerAntwort.message) fehlerText = fehlerAntwort.message;
                } catch (_) {
                    // Bei Netzwerkfehlern gibt es manchmal keinen lesbaren Antworttext.
                }
            }
        }
        if (fehlerText === "Unbekannte Aktion.") {
            fehlerText = "Der Support ist in Supabase noch nicht aktiviert. Bitte aktualisiere dort die Funktion „account-management“.";
        }
        meldung.textContent = fehlerText || "Deine Nachricht konnte nicht gesendet werden. Prüfe die Internetverbindung und versuche es erneut.";
        meldung.classList.add("meldung-fehler");
        return;
    }

    form.reset();
    meldung.textContent = "Danke! Deine Nachricht wurde an den Support gesendet.";
    meldung.classList.remove("meldung-fehler");
    await supportNachrichtenLaden();
}

async function supportNachrichtenLaden() {
    const bereiche = Array.from(document.querySelectorAll(".support-nachrichten"));
    if (!bereiche.length || !aktuelleUserId || gastModus) return;

    bereiche.forEach(function (bereich) {
        bereich.replaceChildren();
        const laden = document.createElement("p");
        laden.textContent = "Deine Support-Nachrichten werden geladen …";
        bereich.appendChild(laden);
    });

    const { data, error } = await supabaseClient.functions.invoke("account-management", {
        body: { action: "list-support" }
    });

    if (error || !data || !data.ok || !Array.isArray(data.messages)) {
        console.error("Support-Nachrichten konnten nicht geladen werden:", error || (data && data.message));
        bereiche.forEach(function (bereich) {
            bereich.replaceChildren();
            const hinweis = document.createElement("p");
            hinweis.textContent = "Deine Nachrichten konnten gerade nicht geladen werden. Bitte aktualisiere es später erneut.";
            hinweis.className = "support-ladefehler";
            bereich.appendChild(hinweis);
        });
        return;
    }

    bereiche.forEach(function (bereich) {
        bereich.replaceChildren();
        if (data.messages.length === 0) {
            const leer = document.createElement("p");
            leer.textContent = "Du hast noch keine Support-Nachrichten gesendet.";
            bereich.appendChild(leer);
            return;
        }

        data.messages.forEach(function (nachricht) {
            const karte = document.createElement("article");
            karte.className = "support-nachrichten-karte";

            const kopf = document.createElement("div");
            kopf.className = "support-nachrichten-meta";
            const art = document.createElement("strong");
            art.textContent = supportKategorien[nachricht.category] || "Support-Nachricht";
            const zeit = document.createElement("time");
            zeit.dateTime = nachricht.created_at || "";
            zeit.textContent = supportDatumFormatieren(nachricht.created_at);
            kopf.append(art, zeit);

            const text = document.createElement("p");
            text.className = "support-eigene-nachricht";
            text.textContent = nachricht.message || "";
            karte.append(kopf, text);

            if (nachricht.reply && nachricht.reply.trim()) {
                const antwort = document.createElement("div");
                antwort.className = "support-antwort";
                const antwortTitel = document.createElement("strong");
                antwortTitel.textContent = "Antwort vom Support";
                const antwortText = document.createElement("p");
                antwortText.textContent = nachricht.reply;
                antwort.append(antwortTitel, antwortText);
                if (nachricht.replied_at) {
                    const antwortZeit = document.createElement("time");
                    antwortZeit.dateTime = nachricht.replied_at;
                    antwortZeit.textContent = supportDatumFormatieren(nachricht.replied_at);
                    antwort.appendChild(antwortZeit);
                }
                karte.appendChild(antwort);
            } else {
                const offen = document.createElement("p");
                offen.className = "support-antwort-offen";
                offen.textContent = "Noch keine Antwort vom Support.";
                karte.appendChild(offen);
            }

            bereich.appendChild(karte);
        });
    });
}

function supportDatumFormatieren(wert) {
    if (!wert) return "Datum unbekannt";
    const datum = new Date(wert);
    if (Number.isNaN(datum.getTime())) return "Datum unbekannt";
    return new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" }).format(datum);
}

function authMeldungSetzen(elementId, text, istFehler) {
    const element = document.getElementById(elementId);
    if (!element) return;
    element.textContent = text;
    element.classList.toggle("meldung-fehler", Boolean(istFehler));
}

function seitenAdresse() {
    return location.href.split(/[#?]/)[0];
}

function emailGueltig(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

function formularAnzeigen(id) {
    ["anmeldeFormular", "passwortVergessenForm", "passwortNeuForm"].forEach(function (formId) {
        document.getElementById(formId).classList.toggle("versteckt", formId !== id);
    });
}

function kontoBereichVorbereiten() {
    document.getElementById("kontoLoeschBestaetigung").value = "";
    document.getElementById("kontoLoeschenButton").disabled = true;
    authMeldungSetzen("kontoLoeschenMeldung", "", false);
}

function kontoEmailSetzen(user) {
    const anzeige = document.getElementById("kontoEmailAnzeige");
    if (anzeige) anzeige.textContent = user && user.email ? "Angemeldet als " + user.email : "";
}

function neuesPasswortFormularZeigen() {
    bereichZeigen("authBereich");
    formularAnzeigen("passwortNeuForm");
    authMeldungSetzen("passwortNeuMeldung", "", false);
}

function linkFehlerPruefen() {
    if (!/error_code=|error=access_denied/.test(location.hash)) return;
    history.replaceState(null, "", seitenAdresse());
    passwortWiederherstellung = false;
    formularAnzeigen("anmeldeFormular");
    authMeldungSetzen("authFehler", "Der Link ist abgelaufen oder wurde schon benutzt. Fordere über „Passwort vergessen?“ einen neuen an.", true);
}

async function nachAnmeldung(user) {
    gastModus = false;
    try { localStorage.removeItem(GAST_SCHLUESSEL); } catch (fehler) { /* ignorieren */ }
    document.body.classList.remove("gast-modus");
    aktuelleUserId = user.id;
    kontoEmailSetzen(user);
    bereichZeigen("kassenBereich");
    kontoBereichVorbereiten();
    await kassenLaden();
    await supportNachrichtenLaden();
}

async function registrieren() {
    const email = document.getElementById("emailInput").value.trim().toLowerCase();
    const passwort = document.getElementById("passwortInput").value;

    if (email === "" || passwort === "") {
        authMeldungSetzen("authFehler", "Bitte E-Mail-Adresse und Passwort eintragen.", true);
        return;
    }
    if (!emailGueltig(email)) {
        authMeldungSetzen("authFehler", "Bitte gib eine gültige E-Mail-Adresse ein.", true);
        return;
    }
    if (passwort.length < 8 || passwort.length > 128) {
        authMeldungSetzen("authFehler", "Das Passwort muss mindestens 8 Zeichen haben.", true);
        return;
    }

    const { data, error } = await supabaseClient.auth.signUp({
        email: email,
        password: passwort,
        options: { emailRedirectTo: seitenAdresse() }
    });

    if (error) {
        console.error("Fehler beim Erstellen des Kontos:", error);
        const zuViele = error.status === 429;
        authMeldungSetzen("authFehler", zuViele
            ? "Zu viele Versuche. Bitte warte ein paar Minuten und probiere es dann erneut."
            : "Das Konto konnte nicht erstellt werden. Prüfe die Eingaben oder versuche es später erneut.", true);
        return;
    }

    if (data.session) {
        authMeldungSetzen("authFehler", "", false);
        await nachAnmeldung(data.user);
        return;
    }

    authMeldungSetzen("authFehler", "Fast geschafft: Wenn die Adresse noch nicht registriert war, haben wir dir eine E-Mail geschickt. Klicke auf den Link darin, danach kannst du dich anmelden. Schau auch im Spam-Ordner nach.", false);
}

async function anmelden() {
    const email = document.getElementById("emailInput").value.trim().toLowerCase();
    const passwort = document.getElementById("passwortInput").value;

    if (email === "" || passwort === "") {
        authMeldungSetzen("authFehler", "Bitte E-Mail-Adresse und Passwort eintragen.", true);
        return;
    }

    const { data, error } = await supabaseClient.auth.signInWithPassword({
        email: email,
        password: passwort
    });

    if (error) {
        if (error.code === "email_not_confirmed" || /not confirmed/i.test(error.message || "")) {
            authMeldungSetzen("authFehler", "Bitte bestätige zuerst deine E-Mail-Adresse. Den Link findest du in deinem Postfach (auch im Spam-Ordner).", true);
        } else if (error.status === 429) {
            authMeldungSetzen("authFehler", "Zu viele Versuche. Bitte warte ein paar Minuten.", true);
        } else {
            authMeldungSetzen("authFehler", "Anmeldung nicht möglich. Prüfe E-Mail-Adresse und Passwort.", true);
        }
        return;
    }

    authMeldungSetzen("authFehler", "", false);
    await nachAnmeldung(data.user);
}

async function passwortLinkAnfordern(event) {
    event.preventDefault();
    const email = document.getElementById("wiederherstellungEmailInput").value.trim().toLowerCase();
    const button = document.getElementById("passwortLinkButton");

    if (!emailGueltig(email)) {
        authMeldungSetzen("passwortResetMeldung", "Bitte gib eine gültige E-Mail-Adresse ein.", true);
        return;
    }

    button.disabled = true;
    authMeldungSetzen("passwortResetMeldung", "Einen Moment …", false);
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: seitenAdresse() });
    button.disabled = false;

    if (error && error.status === 429) {
        authMeldungSetzen("passwortResetMeldung", "Zu viele Anfragen. Bitte warte ein paar Minuten und versuche es dann erneut.", true);
        return;
    }
    if (error) console.error("Fehler beim Anfordern des Passwort-Links:", error);

    // Absichtlich immer dieselbe Antwort, damit niemand herausfinden kann, wer ein Konto hat.
    authMeldungSetzen("passwortResetMeldung", "Wenn zu dieser E-Mail-Adresse ein Konto gehört, haben wir dir einen Link zum Zurücksetzen geschickt. Schau auch im Spam-Ordner nach.", false);
}

async function neuesPasswortSpeichern(event) {
    event.preventDefault();
    const passwort = document.getElementById("neuesPasswortInput").value;
    const wiederholung = document.getElementById("neuesPasswortWiederholungInput").value;

    if (passwort.length < 8 || passwort.length > 128) {
        authMeldungSetzen("passwortNeuMeldung", "Das neue Passwort muss mindestens 8 Zeichen haben.", true);
        return;
    }
    if (passwort !== wiederholung) {
        authMeldungSetzen("passwortNeuMeldung", "Die beiden Passwörter sind nicht gleich.", true);
        return;
    }

    const button = document.getElementById("passwortNeuButton");
    button.disabled = true;
    const { error } = await supabaseClient.auth.updateUser({ password: passwort });
    button.disabled = false;

    if (error) {
        console.error("Fehler beim Speichern des neuen Passworts:", error);
        authMeldungSetzen("passwortNeuMeldung", error.code === "same_password"
            ? "Das neue Passwort muss sich vom alten unterscheiden."
            : "Das Passwort konnte nicht geändert werden. Der Link ist vielleicht abgelaufen. Fordere einen neuen an.", true);
        return;
    }

    document.getElementById("neuesPasswortInput").value = "";
    document.getElementById("neuesPasswortWiederholungInput").value = "";
    passwortWiederherstellung = false;
    gastModus = false;
    try { localStorage.removeItem(GAST_SCHLUESSEL); } catch (fehler) { /* ignorieren */ }
    document.body.classList.remove("gast-modus");
    history.replaceState(null, "", seitenAdresse());
    await pruefeEingeloggt();
}

// ---------- ANZEIGE WECHSELN ----------

function bereichZeigen(name) {
    ["authBereich", "kassenBereich", "appBereich"].forEach(function (id) {
        document.getElementById(id).classList.toggle("versteckt", id !== name);
    });
}

// ---------- LOGIN ----------

async function kontoUndDatenLoeschen() {
    const button = document.getElementById("kontoLoeschenButton");
    const meldungId = "kontoLoeschenMeldung";
    if (document.getElementById("kontoLoeschBestaetigung").value.trim().toLocaleUpperCase("de") !== "LÖSCHEN") {
        authMeldungSetzen(meldungId, "Tippe zuerst LÖSCHEN in das Bestätigungsfeld.", true);
        return;
    }
    if (!confirm("Wirklich fortfahren? Dein Konto und alle Klassenkassen-Daten werden dauerhaft gelöscht.")) return;

    button.disabled = true;
    authMeldungSetzen(meldungId, "Konto und Daten werden gelöscht …", false);
    const { data, error } = await supabaseClient.functions.invoke("account-management", {
        body: { action: "delete-account" }
    });

    if (error || !data || !data.ok) {
        button.disabled = false;
        authMeldungSetzen(meldungId, data && data.message ? data.message : "Der Kontoservice ist noch nicht erreichbar. Es wurde keine Löschbestätigung erhalten.", true);
        if (error) console.error("Fehler beim Löschen des Kontos:", error);
        return;
    }

    sessionStorage.removeItem("aktuelleKlassenkasseId");
    await supabaseClient.auth.signOut();
    location.reload();
}

async function abmelden() {
    if (gastModus) {
        gastModusBeenden();
        return;
    }
    sessionStorage.removeItem("aktuelleKlassenkasseId");
    await supabaseClient.auth.signOut();
    location.reload();
}

async function pruefeEingeloggt() {
    if (passwortWiederherstellung) {
        neuesPasswortFormularZeigen();
        return;
    }

    if (gastModus) {
        document.body.classList.add("gast-modus");
        aktuelleUserId = LOKALE_USER_ID;
        const gespeicherteId = sessionStorage.getItem("aktuelleKlassenkasseId");
        if (gespeicherteId) {
            const { data: kasse } = await datenbank().from("kassen").select("id, name").eq("id", gespeicherteId).maybeSingle();
            if (kasse) {
                await kasseOeffnen(kasse.id, kasse.name);
                return;
            }
            sessionStorage.removeItem("aktuelleKlassenkasseId");
        }
        bereichZeigen("kassenBereich");
        kontoBereichVorbereiten();
        await kassenLaden();
        return;
    }

    const { data, error } = await supabaseClient.auth.getSession();
    if (error) {
        console.error("Fehler beim Prüfen der Anmeldung:", error);
        return;
    }

    if (data.session) {
        aktuelleUserId = data.session.user.id;
        kontoEmailSetzen(data.session.user);
        const gespeicherteKasseId = sessionStorage.getItem("aktuelleKlassenkasseId");

        if (gespeicherteKasseId) {
            const { data: kasse, error: kassenFehler } = await datenbank()
                .from("kassen")
                .select("id, name")
                .eq("id", gespeicherteKasseId)
                .maybeSingle();

            if (kassenFehler) {
                console.error("Fehler beim Wiederherstellen der Klassenkasse:", kassenFehler);
            } else if (kasse) {
                await kasseOeffnen(kasse.id, kasse.name);
                await supportNachrichtenLaden();
                return;
            }

            sessionStorage.removeItem("aktuelleKlassenkasseId");
        }

        bereichZeigen("kassenBereich");
        kontoBereichVorbereiten();
        await kassenLaden();
        await supportNachrichtenLaden();
    } else {
        sessionStorage.removeItem("aktuelleKlassenkasseId");
    }
}

// ---------- DESIGN (Theme) ----------

const DESIGN_SCHLUESSEL = "klassenkasse_design";
const DESIGN_FARBEN = { bunt: "#7c4dff", finanz: "#1d4ed8", dunkel: "#0f172a" };

function designSetzen(name) {
    if (!DESIGN_FARBEN[name]) name = "finanz";
    document.documentElement.setAttribute("data-theme", name);
    try { localStorage.setItem(DESIGN_SCHLUESSEL, name); } catch (fehler) { /* ignorieren */ }

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", DESIGN_FARBEN[name]);

    document.querySelectorAll("[data-design]").forEach(function (button) {
        const aktiv = button.dataset.design === name;
        button.classList.toggle("aktiv", aktiv);
        button.setAttribute("aria-pressed", aktiv ? "true" : "false");
    });
}

function designVorbereiten() {
    document.querySelectorAll("[data-design]").forEach(function (button) {
        button.addEventListener("click", function () {
            designSetzen(button.dataset.design);
        });
    });
    designSetzen(document.documentElement.getAttribute("data-theme"));
}

window.onload = function () {
    designVorbereiten();
    document.getElementById("passwortVergessenButton").addEventListener("click", function () {
        document.getElementById("wiederherstellungEmailInput").value = document.getElementById("emailInput").value.trim();
        authMeldungSetzen("passwortResetMeldung", "", false);
        formularAnzeigen("passwortVergessenForm");
    });
    document.getElementById("zurAnmeldungButton").addEventListener("click", function () {
        formularAnzeigen("anmeldeFormular");
    });
    document.getElementById("gastModusButton").addEventListener("click", gastModusStarten);
    document.getElementById("passwortVergessenForm").addEventListener("submit", passwortLinkAnfordern);
    document.getElementById("passwortNeuForm").addEventListener("submit", neuesPasswortSpeichern);
    document.getElementById("passwortInput").addEventListener("keydown", function (event) {
        if (event.key === "Enter") anmelden();
    });
    linkFehlerPruefen();
    document.getElementById("kontoLoeschenButton").addEventListener("click", kontoUndDatenLoeschen);
    document.querySelectorAll(".support-form").forEach(function (form) {
        form.addEventListener("submit", supportNachrichtSenden);
    });
    document.querySelectorAll(".support-aktualisieren").forEach(function (button) {
        button.addEventListener("click", supportNachrichtenLaden);
    });
    document.querySelectorAll(".support-box").forEach(function (box) {
        box.addEventListener("toggle", function () {
            if (box.open) supportNachrichtenLaden();
        });
    });
    document.getElementById("kontoLoeschBestaetigung").addEventListener("input", function () {
        const bestaetigt = this.value.trim().toLocaleUpperCase("de") === "LÖSCHEN";
        document.getElementById("kontoLoeschenButton").disabled = !bestaetigt;
    });
    document.getElementById("schuelerSuche").addEventListener("input", schuelerFilterAnwenden);
    document.getElementById("kasseErstellenForm").addEventListener("submit", function (event) {
        event.preventDefault();
        kasseErstellen();
    });
    document.getElementById("mehrereSchuelerForm").addEventListener("submit", function (event) {
        event.preventDefault();
        mehrereSchuelerHinzufuegen();
    });
    document.getElementById("namenTextFilternButton").addEventListener("click", function () {
        namenAusTextFiltern();
    });
    document.getElementById("schuelerFotoButton").addEventListener("click", function () {
        document.getElementById("schuelerFotoInput").click();
    });
    document.getElementById("schuelerFotoInput").addEventListener("change", function (event) {
        const fotos = Array.from(event.target.files || []);
        if (fotos.length) textAusFotosLesen(fotos);
    });
    document.getElementById("berichtHerunterladenButton").addEventListener("click", berichtHerunterladen);
    document.getElementById("berichtDruckenButton").addEventListener("click", berichtDrucken);
    document.getElementById("klassenfahrtForm").addEventListener("submit", klassenfahrtErstellen);
    document.getElementById("aktivitaetenAktualisieren").addEventListener("click", aktivitaetenLaden);
    document.querySelectorAll(".filter-knopf").forEach(function (button) {
        button.addEventListener("click", function () {
            aktuellerSchuelerFilter = button.dataset.filter;
            schuelerFilterAnwenden();
        });
    });
    schuelerFilterAnwenden();
    pruefeEingeloggt();
};

// ---------- KASSEN-ÜBERSICHT ----------

async function kassenLaden() {
    const liste = document.getElementById("kassenListe");
    liste.innerHTML = "";

    const { data, error } = await datenbank()
        .from("kassen")
        .select("*")
        .order("created_at", { ascending: true });

    if (error) {
        alert("Fehler beim Laden der Kassen: " + error.message);
        return;
    }

    if (data.length === 0) {
        const hinweis = document.createElement("li");
        hinweis.classList.add("leer-hinweis");
        hinweis.textContent = "Noch keine Klassenkasse. Lege unten deine erste an.";
        liste.appendChild(hinweis);
        return;
    }

    data.forEach(function (k) {
        kasseEintragErstellen(k.id, k.name);
    });
}

function kasseEintragErstellen(id, name) {
    const liste = document.getElementById("kassenListe");

    const eintrag = document.createElement("li");

    const oeffnenButton = document.createElement("button");
    oeffnenButton.classList.add("kasse-oeffnen");
    const kassenIcon = document.createElement("span");
    kassenIcon.className = "kasse-icon";
    kassenIcon.setAttribute("aria-hidden", "true");
    kassenIcon.textContent = "€";

    const details = document.createElement("span");
    details.className = "kasse-details";
    const titel = document.createElement("strong");
    titel.className = "kasse-name";
    titel.textContent = name;
    const untertitel = document.createElement("span");
    untertitel.className = "kasse-untertitel";
    untertitel.textContent = "Beiträge und Ausgaben verwalten";
    details.append(titel, untertitel);

    const pfeil = document.createElement("span");
    pfeil.className = "kasse-pfeil";
    pfeil.setAttribute("aria-hidden", "true");
    pfeil.textContent = "›";
    oeffnenButton.append(kassenIcon, details, pfeil);
    oeffnenButton.onclick = function () {
        kasseOeffnen(id, name);
    };

    const umbenennenButton = document.createElement("button");
    umbenennenButton.type = "button";
    umbenennenButton.className = "umbenennen-btn";
    umbenennenButton.textContent = "Umbenennen";
    umbenennenButton.setAttribute("aria-label", "Klassenkasse " + name + " umbenennen");
    umbenennenButton.onclick = async function () {
        const neuerName = prompt("Neuer Name für die Klassenkasse:", name);
        if (neuerName === null) return;

        const bereinigterName = neuerName.trim();
        if (!bereinigterName) {
            alert("Bitte gib einen Namen ein.");
            return;
        }
        if (bereinigterName === name) return;

        const { error } = await datenbank()
            .from("kassen")
            .update({ name: bereinigterName })
            .eq("id", id);

        if (error) {
            alert("Die Klassenkasse konnte nicht umbenannt werden. Bitte versuche es erneut.");
            console.error("Fehler beim Umbenennen der Klassenkasse:", error);
            return;
        }

        await kassenLaden();
    };

    const loeschenButton = document.createElement("button");
    loeschenButton.type = "button";
    loeschenButton.classList.add("loeschen-btn");
    loeschenButton.setAttribute("aria-label", "Klassenkasse " + name + " löschen");
    loeschenButton.title = "Klassenkasse löschen";
    loeschenButton.appendChild(papierkorbIconErstellen());
    loeschenButton.onclick = async function () {
        const sicher = confirm(
            "Klassenkasse \"" + name + "\" wirklich löschen? " +
            "Alle Schüler und Ausgaben darin werden ebenfalls gelöscht."
        );
        if (!sicher) {
            return;
        }

        const { error } = await datenbank()
            .from("kassen")
            .delete()
            .eq("id", id);

        if (error) {
            alert("Fehler beim Löschen: " + error.message);
            return;
        }

        await kassenLaden();
    };

    eintrag.appendChild(oeffnenButton);
    eintrag.appendChild(umbenennenButton);
    eintrag.appendChild(loeschenButton);
    liste.appendChild(eintrag);
}

async function kasseErstellen() {
    const name = document.getElementById("kassenNameInput").value.trim();
    const meldung = document.getElementById("kasseErstellenMeldung");
    const button = document.getElementById("kasseErstellenButton");

    if (name === "") {
        meldung.textContent = "Bitte gib einen Namen für die Klassenkasse ein.";
        meldung.classList.add("meldung-fehler");
        return;
    }

    meldung.textContent = "";
    meldung.classList.remove("meldung-fehler");
    button.disabled = true;
    button.textContent = "Wird angelegt …";

    try {
        const { error } = await datenbank()
            .from("kassen")
            .insert({ user_id: aktuelleUserId, name: name });

        if (error) {
            meldung.textContent = "Die Kasse konnte nicht angelegt werden. Bitte versuche es erneut.";
            meldung.classList.add("meldung-fehler");
            console.error("Fehler beim Anlegen der Klassenkasse:", error);
            return;
        }

        document.getElementById("kassenNameInput").value = "";
        meldung.textContent = "„" + name + "“ wurde angelegt.";
        await kassenLaden();
    } finally {
        button.disabled = false;
        button.textContent = "Kasse anlegen";
    }
}

async function kasseOeffnen(id, name) {
    aktuelleKasseId = id;
    sessionStorage.setItem("aktuelleKlassenkasseId", id);
    document.getElementById("kassenTitel").textContent = name;
    document.getElementById("schuelerSuche").value = "";
    aktuellerSchuelerFilter = "alle";
    bereichZeigen("appBereich");
    await datenLaden();
    await Promise.all([klassenfahrtenLaden(), aktivitaetenLaden()]);
}

async function zurueckZurUebersicht() {
    aktuelleKasseId = null;
    sessionStorage.removeItem("aktuelleKlassenkasseId");
    bereichZeigen("kassenBereich");
    kontoBereichVorbereiten();
    await kassenLaden();
}

// ---------- DATEN LADEN ----------

async function datenLaden() {
    document.getElementById("schuelerListe").innerHTML = "";
    document.getElementById("ausgabenListe").innerHTML = "";

    const { data: schuelerDaten, error: schuelerFehler } = await datenbank()
        .from("schueler")
        .select("*")
        .eq("kasse_id", aktuelleKasseId)
        .order("created_at", { ascending: true });

    if (schuelerFehler) {
        alert("Fehler beim Laden der Schüler: " + schuelerFehler.message);
    } else {
        schuelerDaten.forEach(function (s) {
            schuelerEintragErstellen(s.id, s.name, s.betrag, s.bezahlt, s.bezahlt_am);
        });
    }

    const { data: ausgabenDaten, error: ausgabenFehler } = await datenbank()
        .from("ausgaben")
        .select("*")
        .eq("kasse_id", aktuelleKasseId)
        .order("created_at", { ascending: true });

    if (ausgabenFehler) {
        alert("Fehler beim Laden der Ausgaben: " + ausgabenFehler.message);
    } else {
        ausgabenDaten.forEach(function (a) {
            ausgabeEintragErstellen(a.id, a.zweck, a.betrag, a.created_at);
        });
    }

    kassenstandAktualisieren();
}

// ---------- SCHÜLER ----------

async function schuelerHinzufuegen() {
    const name = document.getElementById("nameInput").value;
    const betrag = document.getElementById("betragInput").value;

    if (name === "" || betrag === "") {
        alert("Bitte Name und Betrag ausfüllen!");
        return;
    }

    const { data, error } = await datenbank()
        .from("schueler")
        .insert({
            user_id: aktuelleUserId,
            kasse_id: aktuelleKasseId,
            name: name,
            betrag: betrag,
            bezahlt: false,
            bezahlt_am: null
        })
        .select()
        .single();

    if (error) {
        alert("Fehler beim Speichern: " + error.message);
        return;
    }

    schuelerEintragErstellen(data.id, data.name, data.betrag, data.bezahlt, data.bezahlt_am);
    kassenstandAktualisieren();

    document.getElementById("nameInput").value = "";
    document.getElementById("betragInput").value = "";
    await aktivitaetProtokollieren("Schüler hinzugefügt", data.name + " · " + geldAnzeigen(data.betrag) + " €");
}

async function mehrereSchuelerHinzufuegen() {
    const namen = document.getElementById("mehrereNamenInput").value
        .split(/\r?\n/)
        .map(function (name) { return name.trim(); })
        .filter(Boolean);
    const betragEingabe = document.getElementById("mehrereBetragInput").value;
    const betrag = Number(betragEingabe);
    const meldung = document.getElementById("mehrereSchuelerMeldung");
    const button = document.getElementById("mehrereSchuelerButton");

    meldung.classList.remove("meldung-fehler");
    if (namen.length === 0 || betragEingabe === "" || !Number.isFinite(betrag) || betrag < 0) {
        meldung.textContent = "Bitte trage mindestens einen Namen und einen gültigen Beitrag ein.";
        meldung.classList.add("meldung-fehler");
        return;
    }

    const neueSchueler = namen.map(function (name) {
        return {
            user_id: aktuelleUserId,
            kasse_id: aktuelleKasseId,
            name: name,
            betrag: betrag,
            bezahlt: false,
            bezahlt_am: null
        };
    });

    button.disabled = true;
    button.textContent = "Wird hinzugefügt …";
    meldung.textContent = "";

    try {
        const { data, error } = await datenbank()
            .from("schueler")
            .insert(neueSchueler)
            .select();

        if (error) {
            meldung.textContent = "Die Namen konnten nicht gespeichert werden. Bitte versuche es erneut.";
            meldung.classList.add("meldung-fehler");
            console.error("Fehler beim Hinzufügen mehrerer Schüler:", error);
            return;
        }

        data.forEach(function (s) {
            schuelerEintragErstellen(s.id, s.name, s.betrag, s.bezahlt, s.bezahlt_am);
        });
        kassenstandAktualisieren();
        document.getElementById("mehrereNamenInput").value = "";
        document.getElementById("mehrereBetragInput").value = "";
        meldung.textContent = namen.length + (namen.length === 1 ? " Schüler wurde" : " Schüler wurden") + " hinzugefügt.";
        await aktivitaetProtokollieren("Schüler hinzugefügt", namen.length + " Schüler auf einmal");
    } finally {
        button.disabled = false;
        button.textContent = "Alle hinzufügen";
    }
}

function namenAusTextFiltern() {
    const quelle = document.getElementById("erkannterTextInput");
    const feld = document.getElementById("mehrereNamenInput");
    const meldung = document.getElementById("namenTextFilterMeldung");
    const zeilen = quelle.value.split(/\r?\n/).map(function (zeile) { return zeile.trim(); }).filter(Boolean);
    const kommaListe = zeilen.filter(function (zeile) { return zeile.includes(","); }).length >= 2;
    const namen = zeilen.map(function (zeile) { return namenAusZeileLesen(zeile, kommaListe); }).filter(Boolean);

    meldung.classList.remove("meldung-fehler");
    if (namen.length === 0) {
        meldung.textContent = "Ich habe keine passenden Namen gefunden. Füge den Text zeilenweise ein; bei „Nachname, Vorname“ hilft das Komma.";
        meldung.classList.add("meldung-fehler");
        return;
    }

    feld.value = namen.join("\n");
    meldung.textContent = namen.length + (namen.length === 1 ? " Name wurde" : " Namen wurden") + " gefunden. Bitte prüfe die Liste.";
}

function tesseractLaden() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);

    return new Promise(function (resolve, reject) {
        const script = document.createElement("script");
        script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
        script.onload = function () {
            if (window.Tesseract) resolve(window.Tesseract);
            else reject(new Error("Texterkennung konnte nicht geladen werden."));
        };
        script.onerror = function () {
            reject(new Error("Texterkennung konnte nicht geladen werden. Bitte prüfe deine Internetverbindung."));
        };
        document.head.appendChild(script);
    });
}

async function textAusFotosLesen(fotos) {
    const button = document.getElementById("schuelerFotoButton");
    const meldung = document.getElementById("fotoAuslesenMeldung");
    const textFeld = document.getElementById("erkannterTextInput");
    let arbeiter = null;
    let fotoNummer = 1;
    const erkannteTexte = [];

    button.disabled = true;
    meldung.classList.remove("meldung-fehler");
    meldung.textContent = "Texterkennung wird vorbereitet …";

    try {
        const tesseract = await tesseractLaden();
        arbeiter = await tesseract.createWorker("deu", 1, {
            logger: function (status) {
                if (status.status === "recognizing text") {
                    meldung.textContent = "Lese Foto " + fotoNummer + " von " + fotos.length + " … " + Math.round(status.progress * 100) + "%";
                } else if (status.status === "loading language traineddata") {
                    meldung.textContent = "Lade die deutsche Texterkennung …";
                }
            }
        });
        await arbeiter.setParameters({ tessedit_pageseg_mode: "3", preserve_interword_spaces: "1" });

        for (fotoNummer = 1; fotoNummer <= fotos.length; fotoNummer += 1) {
            meldung.textContent = "Lese Foto " + fotoNummer + " von " + fotos.length + " …";
            const ergebnis = await arbeiter.recognize(fotos[fotoNummer - 1]);
            erkannteTexte.push(ergebnis.data.text.trim());
        }

        textFeld.value = erkannteTexte.filter(Boolean).join("\n\n");
        textFeld.focus();
        meldung.textContent = textFeld.value
            ? "Der ganze erkannte Text steht jetzt im Feld. Du kannst danach die Namen herausfiltern."
            : "Ich konnte keinen Text erkennen. Bitte versuche ein schärferes Foto.";
    } catch (error) {
        meldung.textContent = error.message || "Das Foto konnte nicht gelesen werden.";
        meldung.classList.add("meldung-fehler");
        console.error("Fehler beim Auslesen des Fotos:", error);
    } finally {
        if (arbeiter) await arbeiter.terminate();
        button.disabled = false;
        document.getElementById("schuelerFotoInput").value = "";
    }
}

function namenAusZeileLesen(zeile, kommaListe) {
    const ueberschriften = new Set([
        "name", "namen", "vorname", "nachname", "schüler", "schueler", "klasse",
        "schule", "liste", "klassenliste", "teilnehmer", "teilnehmerliste", "datum",
        "geburtsdatum", "beitrag", "bezahlt", "unterschrift", "eltern", "lehrkraft",
        "lehrer", "lehrerin", "summe", "adresse", "telefon", "außenlager", "außenlagers",
        "prüfung", "prüfungen", "aufgaben", "lösung", "lösungen", "seite", "gesamt",
        "beispiele", "namensverzeichnis", "jüdischen", "häftlinge", "häftling", "material",
        "unterricht", "ergänzendes", "kz", "kz-außenlager"
    ]);
    const wortMuster = /^[A-ZÄÖÜ][A-Za-zÄÖÜäöüß'’\-]*$/;
    const namensPartikel = new Set(["von", "van", "de", "di", "del", "da", "dos", "du"]);
    const ohneNummer = zeile.trim()
        .replace(/^(?:[•*▪‣-]\s*|[#№]?\s*\d{1,3}\s*[.)\-:]?\s*)+/, "");
    if (kommaListe) {
        const kommaIndex = ohneNummer.indexOf(",");
        if (kommaIndex < 1) return "";

        const nachname = ohneNummer.slice(0, kommaIndex).trim();
        const vornameWorte = [];
        for (const wort of ohneNummer.slice(kommaIndex + 1).trim().split(/\s+/)) {
            const sauber = wort.replace(/^[^A-Za-zÄÖÜäöüß'’\-]+|[^A-Za-zÄÖÜäöüß'’\-]+$/g, "");
            const klein = sauber.toLocaleLowerCase("de-DE");
            if (!sauber || /\d/.test(wort) || ueberschriften.has(klein)) break;
            if (namensPartikel.has(klein) || wortMuster.test(sauber)) vornameWorte.push(sauber);
            else break;
            if (vornameWorte.length === 3) break;
        }
        const vorname = vornameWorte.join(" ");
        if (!namensTeilGueltig(nachname, wortMuster, namensPartikel, ueberschriften) ||
            !namensTeilGueltig(vorname, wortMuster, namensPartikel, ueberschriften)) {
            return "";
        }
        return nachname + " " + vorname;
    }

    const bereinigt = ohneNummer.replace(/[,;|]/g, " ");
    if (!bereinigt || bereinigt.length > 90) return "";

    const kandidaten = [];
    for (const wort of bereinigt.split(/\s+/)) {
        const sauber = wort.replace(/^[^A-Za-zÄÖÜäöüß'’\-]+|[^A-Za-zÄÖÜäöüß'’\-]+$/g, "");
        if (!sauber) continue;
        const klein = sauber.toLocaleLowerCase("de-DE");
        if (ueberschriften.has(klein)) break;
        if (/\d/.test(wort)) break;
        if (namensPartikel.has(klein) || wortMuster.test(sauber)) {
            kandidaten.push(sauber);
            if (kandidaten.length === 4) break;
        } else {
            break;
        }
    }

    return kandidaten.length >= 2 ? kandidaten.join(" ") : "";
}

function namensTeilGueltig(text, wortMuster, namensPartikel, ueberschriften) {
    const worte = text.split(/\s+/).filter(Boolean);
    if (worte.length === 0 || worte.length > 3) return false;
    return worte.every(function (wort) {
        const sauber = wort.replace(/^[^A-Za-zÄÖÜäöüß'’\-]+|[^A-Za-zÄÖÜäöüß'’\-]+$/g, "");
        const klein = sauber.toLocaleLowerCase("de-DE");
        return sauber && !/\d/.test(sauber) && !ueberschriften.has(klein) &&
            (namensPartikel.has(klein) || wortMuster.test(sauber));
    });
}

function heutigesDatum() {
    const heute = new Date();
    const jahr = heute.getFullYear();
    const monat = String(heute.getMonth() + 1).padStart(2, "0");
    const tag = String(heute.getDate()).padStart(2, "0");
    return jahr + "-" + monat + "-" + tag;
}

function datumAlsDate(datum) {
    const teile = datum.split("-").map(Number);
    return new Date(teile[0], teile[1] - 1, teile[2]);
}

function datumAnzeigen(datum) {
    return "📅 " + new Intl.DateTimeFormat("de-DE", {
        day: "2-digit",
        month: "short",
        year: "numeric"
    }).format(datumAlsDate(datum));
}

function datumLang(datum) {
    return new Intl.DateTimeFormat("de-DE", {
        day: "2-digit",
        month: "long",
        year: "numeric"
    }).format(datumAlsDate(datum));
}

function papierkorbIconErstellen() {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.classList.add("papierkorb-icon");

    const deckel = document.createElementNS("http://www.w3.org/2000/svg", "path");
    deckel.setAttribute("d", "M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3");
    deckel.setAttribute("fill", "none");
    deckel.setAttribute("stroke", "currentColor");
    deckel.setAttribute("stroke-width", "1.8");
    deckel.setAttribute("stroke-linecap", "round");
    deckel.setAttribute("stroke-linejoin", "round");
    icon.appendChild(deckel);
    return icon;
}

function geldEinlesen(wert) {
    let bereinigt = String(wert).trim().replace(/[\s€]/g, "");
    if (bereinigt.includes(",") && bereinigt.includes(".")) {
        bereinigt = bereinigt.replace(/\./g, "").replace(",", ".");
    } else {
        bereinigt = bereinigt.replace(",", ".");
    }
    return Number(bereinigt);
}

function geldAnzeigen(wert) {
    return geldEinlesen(wert).toFixed(2).replace(".", ",");
}

function schuelerEintragErstellen(id, name, betrag, bezahlt, bezahltAm) {
    const liste = document.getElementById("schuelerListe");

    const eintrag = document.createElement("li");
    if (bezahlt) {
        eintrag.classList.add("bezahlt");
    }
    eintrag.dataset.id = id;
    eintrag.dataset.betrag = betrag;
    eintrag.dataset.name = name;
    eintrag.dataset.bezahltAm = bezahltAm || "";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = bezahlt;

    const zahlungsdatum = document.createElement("span");
    zahlungsdatum.className = "schueler-datum ausgabe-datum";
    zahlungsdatum.style.display = bezahlt && bezahltAm ? "inline-flex" : "none";
    zahlungsdatum.textContent = bezahltAm ? datumAnzeigen(bezahltAm) : "";
    zahlungsdatum.setAttribute("aria-label", bezahltAm ? "Bezahlt am " + datumLang(bezahltAm) : "");

    checkbox.onchange = async function () {
        eintrag.classList.toggle("bezahlt", checkbox.checked);
        status.textContent = checkbox.checked ? "Bezahlt" : "Offen";
        status.classList.toggle("status-bezahlt", checkbox.checked);

        const neuesDatum = checkbox.checked ? heutigesDatum() : null;
        eintrag.dataset.bezahltAm = neuesDatum || "";
        if (checkbox.checked) {
            zahlungsdatum.textContent = datumAnzeigen(neuesDatum);
            zahlungsdatum.setAttribute("aria-label", "Bezahlt am " + datumLang(neuesDatum));
            zahlungsdatum.style.display = "inline-flex";
        } else {
            zahlungsdatum.style.display = "none";
        }

        const { error } = await datenbank()
            .from("schueler")
            .update({
                bezahlt: checkbox.checked,
                bezahlt_am: checkbox.checked ? neuesDatum : null
            })
            .eq("id", id);

        if (error) {
            alert("Fehler beim Aktualisieren: " + error.message);
        }

        await aktivitaetProtokollieren(checkbox.checked ? "Beitrag bezahlt" : "Zahlung zurückgesetzt", eintrag.dataset.name);
        kassenstandAktualisieren();
    };

    const text = document.createElement("span");
    text.textContent = " " + name + " – " + geldAnzeigen(betrag) + " €";

    const status = document.createElement("span");
    status.className = "zahlungsstatus";
    status.textContent = bezahlt ? "Bezahlt" : "Offen";
    status.classList.toggle("status-bezahlt", bezahlt);

    const bearbeitenButton = document.createElement("button");
    bearbeitenButton.type = "button";
    bearbeitenButton.className = "bearbeiten-btn";
    bearbeitenButton.textContent = "Bearbeiten";
    bearbeitenButton.onclick = function () {
        schuelerBearbeiten(eintrag, text);
    };

    const loeschenButton = document.createElement("button");
    loeschenButton.classList.add("loeschen-btn");
    loeschenButton.setAttribute("aria-label", "Schülerbeitrag von " + name + " löschen");
    loeschenButton.title = "Schülerbeitrag löschen";
    loeschenButton.appendChild(papierkorbIconErstellen());
    loeschenButton.onclick = async function () {
        if (!confirm("Den Beitrag von „" + eintrag.dataset.name + "“ wirklich löschen?")) return;

        const { error } = await datenbank()
            .from("schueler")
            .delete()
            .eq("id", id);

        if (error) {
            alert("Fehler beim Löschen: " + error.message);
            return;
        }

        eintrag.remove();
        await aktivitaetProtokollieren("Schülerbeitrag gelöscht", eintrag.dataset.name);
        schuelerFilterAnwenden();
        kassenstandAktualisieren();
    };

    eintrag.appendChild(checkbox);
    eintrag.appendChild(text);
    eintrag.appendChild(status);
    eintrag.appendChild(zahlungsdatum);
    eintrag.appendChild(bearbeitenButton);
    eintrag.appendChild(loeschenButton);
    liste.appendChild(eintrag);
    schuelerFilterAnwenden();
}

async function schuelerBearbeiten(eintrag, textElement) {
    const neuerName = prompt("Name des Schülers:", eintrag.dataset.name);
    if (neuerName === null) return;
    const bereinigterName = neuerName.trim();
    if (!bereinigterName) {
        alert("Der Name darf nicht leer sein.");
        return;
    }

    const neuerBetragText = prompt("Beitrag in Euro:", String(eintrag.dataset.betrag).replace(".", ","));
    if (neuerBetragText === null) return;
    const neuerBetrag = geldEinlesen(neuerBetragText);
    if (!Number.isFinite(neuerBetrag) || neuerBetrag < 0) {
        alert("Bitte gib einen gültigen Betrag ein.");
        return;
    }

    const { error } = await datenbank()
        .from("schueler")
        .update({ name: bereinigterName, betrag: neuerBetrag })
        .eq("id", eintrag.dataset.id);

    if (error) {
        alert("Der Schülerbeitrag konnte nicht geändert werden.");
        console.error("Fehler beim Bearbeiten des Schülerbeitrags:", error);
        return;
    }

    eintrag.dataset.name = bereinigterName;
    eintrag.dataset.betrag = String(neuerBetrag);
    textElement.textContent = " " + bereinigterName + " – " + geldAnzeigen(neuerBetrag) + " €";
    eintrag.querySelector(".loeschen-btn").setAttribute("aria-label", "Schülerbeitrag von " + bereinigterName + " löschen");
    await aktivitaetProtokollieren("Schülerbeitrag bearbeitet", bereinigterName);
    schuelerFilterAnwenden();
    kassenstandAktualisieren();
}

function schuelerFilterAnwenden() {
    const eintraege = document.querySelectorAll("#schuelerListe li");
    const suchfeld = document.getElementById("schuelerSuche");
    const suchtext = suchfeld ? suchfeld.value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("de") : "";
    let sichtbar = 0;

    eintraege.forEach(function (eintrag) {
        const istBezahlt = eintrag.classList.contains("bezahlt");
        const passtZumStatus = aktuellerSchuelerFilter === "alle" ||
            (aktuellerSchuelerFilter === "bezahlt" && istBezahlt) ||
            (aktuellerSchuelerFilter === "offen" && !istBezahlt);
        const name = (eintrag.dataset.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("de");
        const anzeigen = passtZumStatus && (!suchtext || name.includes(suchtext));
        eintrag.hidden = !anzeigen;
        if (anzeigen) sichtbar += 1;
    });

    document.querySelectorAll(".filter-knopf").forEach(function (button) {
        const istAktiv = button.dataset.filter === aktuellerSchuelerFilter;
        button.classList.toggle("aktiv", istAktiv);
        button.setAttribute("aria-pressed", String(istAktiv));
    });

    const anzahl = document.getElementById("schuelerFilterAnzahl");
    if (anzahl) {
        anzahl.textContent = sichtbar + (sichtbar === 1 ? " Schüler angezeigt" : " Schüler angezeigt");
    }

    const keineTreffer = document.getElementById("schuelerKeineTreffer");
    if (keineTreffer) {
        keineTreffer.classList.toggle("versteckt", eintraege.length === 0 || sichtbar > 0);
    }
}

// ---------- AUSGABEN ----------

async function ausgabeHinzufuegen() {
    const zweck = document.getElementById("zweckInput").value;
    const betrag = document.getElementById("ausgabeBetragInput").value;

    if (zweck === "" || betrag === "") {
        alert("Bitte Zweck und Betrag ausfüllen!");
        return;
    }

    const { data, error } = await datenbank()
        .from("ausgaben")
        .insert({
            user_id: aktuelleUserId,
            kasse_id: aktuelleKasseId,
            zweck: zweck,
            betrag: betrag
        })
        .select()
        .single();

    if (error) {
        alert("Fehler beim Speichern: " + error.message);
        return;
    }

    ausgabeEintragErstellen(data.id, data.zweck, data.betrag, data.created_at);
    kassenstandAktualisieren();

    document.getElementById("zweckInput").value = "";
    document.getElementById("ausgabeBetragInput").value = "";
    await aktivitaetProtokollieren("Ausgabe hinzugefügt", zweck + " · " + geldAnzeigen(betrag) + " €");
}

function ausgabeEintragErstellen(id, zweck, betrag, erstelltAm) {
    const liste = document.getElementById("ausgabenListe");

    const eintrag = document.createElement("li");
    eintrag.dataset.id = id;
    eintrag.dataset.betrag = betrag;
    eintrag.dataset.zweck = zweck;
    eintrag.dataset.datum = erstelltAm ? String(erstelltAm).slice(0, 10) : heutigesDatum();

    const text = document.createElement("span");
    text.textContent = zweck + " – " + geldAnzeigen(betrag) + " €";

    const datum = document.createElement("span");
    datum.className = "ausgabe-datum";
    const datumsWert = erstelltAm ? new Date(erstelltAm) : new Date();
    datum.textContent = "📅 " + new Intl.DateTimeFormat("de-DE", {
        day: "2-digit",
        month: "short",
        year: "numeric"
    }).format(datumsWert);
    datum.setAttribute("aria-label", "Erfasst am " + new Intl.DateTimeFormat("de-DE", {
        day: "2-digit",
        month: "long",
        year: "numeric"
    }).format(datumsWert));

    const bearbeitenButton = document.createElement("button");
    bearbeitenButton.type = "button";
    bearbeitenButton.className = "bearbeiten-btn";
    bearbeitenButton.textContent = "Bearbeiten";
    bearbeitenButton.onclick = function () {
        ausgabeBearbeiten(eintrag, text);
    };

    const loeschenButton = document.createElement("button");
    loeschenButton.classList.add("loeschen-btn");
    loeschenButton.setAttribute("aria-label", zweck + " löschen");
    loeschenButton.title = "Ausgabe löschen";
    loeschenButton.appendChild(papierkorbIconErstellen());
    loeschenButton.onclick = async function () {
        if (!confirm("Die Ausgabe „" + eintrag.dataset.zweck + "“ wirklich löschen?")) return;

        if (gastModus) {
            const { data: vorhandeneBelege } = await datenbank().from("belege").select("*").eq("ausgabe_id", id);
            for (const beleg of (vorhandeneBelege || [])) {
                if (beleg.lokal_datei_id) await lokaleBelegDateiLoeschen(beleg.lokal_datei_id);
            }
            await datenbank().from("belege").delete().eq("ausgabe_id", id);
        }
        const { error } = await datenbank()
            .from("ausgaben")
            .delete()
            .eq("id", id);

        if (error) {
            alert("Fehler beim Löschen: " + error.message);
            return;
        }

        eintrag.remove();
        await aktivitaetProtokollieren("Ausgabe gelöscht", eintrag.dataset.zweck);
        kassenstandAktualisieren();
    };

    const belegBereich = document.createElement("div"); belegBereich.className = "beleg-bereich";
    const belegInput = document.createElement("input"); belegInput.type = "file"; belegInput.accept = "application/pdf,image/jpeg,image/png,image/webp"; belegInput.hidden = true;
    const belegButton = document.createElement("button"); belegButton.type = "button"; belegButton.textContent = "＋ Beleg"; belegButton.className = "beleg-button";
    belegButton.onclick = function () { belegInput.click(); };
    belegInput.onchange = function () { belegDateiWaehlen(id, zweck, belegInput); };
    const belegListe = document.createElement("div"); belegListe.className = "beleg-liste";
    belegBereich.append(belegInput, belegButton, belegListe);
    eintrag.appendChild(text);
    eintrag.appendChild(datum);
    eintrag.appendChild(bearbeitenButton);
    eintrag.appendChild(loeschenButton);
    eintrag.appendChild(belegBereich);
    liste.appendChild(eintrag);
    belegeFuerAusgabeLaden(id, belegListe);
}

async function ausgabeBearbeiten(eintrag, textElement) {
    const neuerZweck = prompt("Wofür war die Ausgabe?", eintrag.dataset.zweck);
    if (neuerZweck === null) return;
    const bereinigterZweck = neuerZweck.trim();
    if (!bereinigterZweck) {
        alert("Der Zweck darf nicht leer sein.");
        return;
    }

    const neuerBetragText = prompt("Betrag in Euro:", String(eintrag.dataset.betrag).replace(".", ","));
    if (neuerBetragText === null) return;
    const neuerBetrag = geldEinlesen(neuerBetragText);
    if (!Number.isFinite(neuerBetrag) || neuerBetrag < 0) {
        alert("Bitte gib einen gültigen Betrag ein.");
        return;
    }

    const { error } = await datenbank()
        .from("ausgaben")
        .update({ zweck: bereinigterZweck, betrag: neuerBetrag })
        .eq("id", eintrag.dataset.id);

    if (error) {
        alert("Die Ausgabe konnte nicht geändert werden.");
        console.error("Fehler beim Bearbeiten der Ausgabe:", error);
        return;
    }

    eintrag.dataset.zweck = bereinigterZweck;
    eintrag.dataset.betrag = String(neuerBetrag);
    textElement.textContent = bereinigterZweck + " – " + geldAnzeigen(neuerBetrag) + " €";
    eintrag.querySelector(".loeschen-btn").setAttribute("aria-label", bereinigterZweck + " löschen");
    await aktivitaetProtokollieren("Ausgabe bearbeitet", bereinigterZweck);
    kassenstandAktualisieren();
}

function berichtDatenErstellen() {
    const schueler = Array.from(document.querySelectorAll("#schuelerListe li")).map(function (eintrag) {
        return {
            name: eintrag.dataset.name,
            betrag: geldEinlesen(eintrag.dataset.betrag),
            bezahlt: eintrag.querySelector('input[type="checkbox"]').checked,
            datum: eintrag.dataset.bezahltAm || ""
        };
    });
    const ausgaben = Array.from(document.querySelectorAll("#ausgabenListe li")).map(function (eintrag) {
        return {
            zweck: eintrag.dataset.zweck,
            betrag: geldEinlesen(eintrag.dataset.betrag),
            datum: eintrag.dataset.datum || ""
        };
    });
    const einnahmen = schueler.filter(function (s) { return s.bezahlt; })
        .reduce(function (summe, s) { return summe + s.betrag; }, 0);
    const ausgabenSumme = ausgaben.reduce(function (summe, a) { return summe + a.betrag; }, 0);

    return {
        name: document.getElementById("kassenTitel").textContent,
        schueler: schueler,
        ausgaben: ausgaben,
        beitragGesamt: schueler.reduce(function (summe, s) { return summe + s.betrag; }, 0),
        einnahmen: einnahmen,
        ausgabenSumme: ausgabenSumme,
        kassenstand: einnahmen - ausgabenSumme
    };
}

function datumFuerBericht(datum) {
    return datum ? datumLang(String(datum).slice(0, 10)) : "—";
}

function csvWert(wert) {
    const text = String(wert == null ? "" : wert);
    return '"' + text.replace(/"/g, '""') + '"';
}

function berichtHerunterladen() {
    const bericht = berichtDatenErstellen();
    const zeilen = [
        ["Klassenkasse", bericht.name],
        ["Erstellt am", datumLang(heutigesDatum())],
        ["Beiträge gesamt", geldAnzeigen(bericht.beitragGesamt) + " €"],
        ["Eingenommen", geldAnzeigen(bericht.einnahmen) + " €"],
        ["Ausgegeben", geldAnzeigen(bericht.ausgabenSumme) + " €"],
        ["Kassenstand", geldAnzeigen(bericht.kassenstand) + " €"],
        [],
        ["Art", "Name oder Zweck", "Betrag (€)", "Status", "Datum"]
    ];

    bericht.schueler.forEach(function (s) {
        zeilen.push(["Beitrag", s.name, geldAnzeigen(s.betrag), s.bezahlt ? "Bezahlt" : "Offen", datumFuerBericht(s.datum)]);
    });
    bericht.ausgaben.forEach(function (a) {
        zeilen.push(["Ausgabe", a.zweck, geldAnzeigen(a.betrag), "", datumFuerBericht(a.datum)]);
    });

    const csv = "\uFEFF" + zeilen.map(function (zeile) {
        return zeile.map(csvWert).join(";");
    }).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    const dateiname = bericht.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "") || "Klassenkasse";
    link.href = URL.createObjectURL(blob);
    link.download = dateiname + "-Bericht-" + heutigesDatum() + ".csv";
    link.click();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
}

function htmlSicher(text) {
    return String(text == null ? "" : text).replace(/[&<>"']/g, function (zeichen) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[zeichen];
    });
}

function berichtDrucken() {
    const bericht = berichtDatenErstellen();
    const druckFenster = window.open("", "_blank", "width=900,height=750");
    if (!druckFenster) {
        alert("Der Bericht konnte nicht geöffnet werden. Bitte erlaube Pop-ups für diese App.");
        return;
    }

    const schuelerZeilen = bericht.schueler.map(function (s) {
        return "<tr><td>Beitrag</td><td>" + htmlSicher(s.name) + "</td><td>" + geldAnzeigen(s.betrag) + " €</td><td>" +
            (s.bezahlt ? "Bezahlt" : "Offen") + "</td><td>" + htmlSicher(datumFuerBericht(s.datum)) + "</td></tr>";
    }).join("");
    const ausgabenZeilen = bericht.ausgaben.map(function (a) {
        return "<tr><td>Ausgabe</td><td>" + htmlSicher(a.zweck) + "</td><td>" + geldAnzeigen(a.betrag) + " €</td><td>—</td><td>" +
            htmlSicher(datumFuerBericht(a.datum)) + "</td></tr>";
    }).join("");

    druckFenster.document.open();
    druckFenster.document.write("<!doctype html><html lang=\"de\"><head><meta charset=\"utf-8\"><title>" +
        "Kassenbericht – " + htmlSicher(bericht.name) + "</title><style>body{font:14px Arial,sans-serif;margin:32px;color:#263746}" +
        "h1{color:#234638} .summen{display:flex;gap:24px;margin:20px 0} .summen div{padding:10px;background:#f1f6f2;border-radius:6px}" +
        "table{width:100%;border-collapse:collapse;margin-top:18px}th,td{padding:8px;border-bottom:1px solid #dfe6e2;text-align:left}" +
        "th{background:#edf4ef}@media print{body{margin:10mm}}</style></head><body><h1>Kassenbericht: " +
        htmlSicher(bericht.name) + "</h1><p>Erstellt am " + htmlSicher(datumLang(heutigesDatum())) + "</p><div class=\"summen\">" +
        "<div>Beiträge gesamt<br><strong>" + geldAnzeigen(bericht.beitragGesamt) + " €</strong></div><div>Eingenommen<br><strong>" +
        geldAnzeigen(bericht.einnahmen) + " €</strong></div><div>Ausgegeben<br><strong>" + geldAnzeigen(bericht.ausgabenSumme) +
        " €</strong></div><div>Kassenstand<br><strong>" + geldAnzeigen(bericht.kassenstand) + " €</strong></div></div>" +
        "<table><thead><tr><th>Art</th><th>Name oder Zweck</th><th>Betrag</th><th>Status</th><th>Datum</th></tr></thead><tbody>" +
        schuelerZeilen + ausgabenZeilen + "</tbody></table></body></html>");
    druckFenster.document.close();
    druckFenster.focus();
    setTimeout(function () { druckFenster.print(); }, 300);
}

// ---------- KASSENSTAND ----------

function kassenstandAktualisieren() {
    schuelerFilterAnwenden();
    const schuelerEintraege = document.querySelectorAll("#schuelerListe li");
    let einnahmen = 0;
    let beitraegeGesamt = 0;
    schuelerEintraege.forEach(function (eintrag) {
        const betrag = parseFloat(eintrag.dataset.betrag) || 0;
        beitraegeGesamt += betrag;
        if (eintrag.classList.contains("bezahlt")) {
            einnahmen += betrag;
        }
    });

    const ausgabenEintraege = document.querySelectorAll("#ausgabenListe li");
    let ausgaben = 0;
    ausgabenEintraege.forEach(function (eintrag) {
        ausgaben += parseFloat(eintrag.dataset.betrag);
    });

    document.getElementById("summeEinnahmen").textContent = einnahmen.toFixed(2);
    document.getElementById("summeAusgaben").textContent = ausgaben.toFixed(2);
    document.getElementById("kassenstand").textContent = (einnahmen - ausgaben).toFixed(2);

    const betragOffen = beitraegeGesamt - einnahmen;
    document.getElementById("beitraegeGesamt").textContent = beitraegeGesamt.toFixed(2).replace(".", ",");
    document.getElementById("beitraegeBezahlt").textContent = einnahmen.toFixed(2).replace(".", ",");
    document.getElementById("beitraegeOffen").textContent = betragOffen.toFixed(2).replace(".", ",");
}
