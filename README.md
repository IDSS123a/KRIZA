# IDSS – zaštićeni dokument

`index.html` je samostalan dokument. Sadrži samo PIN ekran i šifrovan sadržaj
(AES-256-GCM, ključ izveden iz 6-cifrenog PIN-a preko PBKDF2-SHA-256 sa 1.000.000 iteracija).
Bez tačnog PIN-a sadržaj nije čitljiv, ni u izvornom kodu ni u repozitoriju.

## Izmjena sadržaja

1. Otvoreni (nešifrovani) dokument se čuva **samo lokalno** u `private/source.html`.
   Folder `private/` je u `.gitignore` i nikad se ne šalje na GitHub.
2. Izmijenite `private/source.html` (struktura ostaje ista: `#lockScreen`, `#protectedApp`,
   skripta sa sekcijama `// ── 1. PIN …` i `// ── 2. …`).
3. Pokrenite (Node.js 18+, bez dodatnih paketa):

   ```bash
   node tools/build.mjs
   ```

   Skripta traži PIN, šifruje dokument, napravi novi `index.html` i provjeri da nijedna
   riječ iz zaštićenog dijela nije vidljiva u javnom fajlu.
4. Commit i push samo `index.html`.

## Ponašanje

- Pogrešan PIN: poruka „Pogrešan PIN. Pristup odbijen.“; nakon 5 pogrešnih unosa pauza
  (30 s, zatim duplo, najviše 15 min).
- „Zaključaj“, napuštanje stranice ili 15 minuta neaktivnosti: sadržaj se briše iz stranice.
- Naslov taba prije otključavanja je neutralan.

## Fajlovi

| Fajl | Namjena |
|---|---|
| `index.html` | Objavljeni, šifrovani dokument |
| `tools/build.mjs` | Šifrovanje i sastavljanje `index.html` |
| `assets/idss-logo.png` | Zvanični logotip škole – jedini logo u dokumentu (build ga ugrađuje automatski) |
| `tools/loader.js` | PIN provjera, dešifrovanje, zaključavanje (ugrađuje se u `index.html`) |
| `private/source.html` | Otvoreni izvor – samo lokalno, nije u repozitoriju |
