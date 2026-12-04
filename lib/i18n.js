// Server-side texts (error messages) in English and Swedish.
// The site language is the "language" setting; English is the default.
const SV = {
  'Name': 'Namn',
  'Description': 'Beskrivning',
  'Not logged in': 'Inte inloggad',
  'Name is missing': 'Namn saknas',
  'Add to {table}': 'Lägg till i {table}',
  'Paste the link to the tab: open the tab in Google Sheets and copy the address from the browser.': 'Klistra in länken till fliken: öppna fliken i Google Sheets och kopiera adressen från webbläsaren.',
  'That tab is in another Google Sheet than the one linked in Settings.': 'Fliken ligger i ett annat Google-kalkylark än det som är länkat i Inställningar.',
  'The tab is empty. Write the column names in its first row.': 'Fliken är tom. Skriv kolumnnamnen i dess första rad.',
  'This table is edited in its Google Sheet.': 'Den här tabellen redigeras i sitt Google-kalkylark.',
  'That does not look like a Google Sheet link.': 'Det ser inte ut som en länk till ett Google-kalkylark.',
  'The Google Sheet tab could not be read. Check that the sheet is shared as "Anyone with the link can view" and that the tab exists.': 'Fliken i Google-kalkylarket kunde inte läsas. Kontrollera att kalkylarket delas som "Alla med länken kan visa" och att fliken finns.',
  'Title': 'Titel',
  'Date': 'Datum',
  'End date': 'Slutdatum',
  'For events over several days': 'För evenemang som pågår flera dagar',
  'Image': 'Bild',
  'Link': 'Länk',
  'Add an event': 'Lägg till ett evenemang',
  '"{col}" must be an image link starting with https://.': '"{col}" måste vara en bildlänk som börjar med https://.',
  '"{col}" must be a date.': '"{col}" måste vara ett datum.',
  'The page does not exist': 'Sidan finns inte',
  'The home page cannot be deleted': 'Startsidan kan inte tas bort',
  'Too many attempts. Wait 15 minutes.': 'För många försök. Vänta 15 minuter.',
  'Wrong email or password': 'Fel e-post eller lösenord',
  'The password must be at least 8 characters.': 'Lösenordet måste vara minst 8 tecken.',
  'The current password is not correct.': 'Nuvarande lösenord stämmer inte.',
  'Enter a valid email address.': 'Ange en giltig e-postadress.',
  'The person is already an admin.': 'Personen är redan admin.',
  'Admin not found.': 'Admin finns inte.',
  'You cannot remove yourself.': 'Du kan inte ta bort dig själv.',
  'There must be at least one admin.': 'Det måste finnas minst en admin.',
  'No file': 'Ingen fil',
  'The file is too large (max 25 MB)': 'Filen är för stor (max 25 MB)',
  'File storage is full ({mb} MB). Delete old files first.': 'Fillagringen är full ({mb} MB). Ta bort gamla filer först.',
  'The page is too long.': 'Sidan är för lång.',
  'The table does not exist.': 'Tabellen finns inte.',
  'The row does not exist.': 'Raden finns inte.',
  '"{col}" must be filled in.': '"{col}" måste fyllas i.',
  '"{col}" is too long (max {n} characters).': '"{col}" är för lång (max {n} tecken).',
  '"{col}" must be a web address starting with http:// or https://.': '"{col}" måste vara en webbadress som börjar med http:// eller https://.',
  '"{col}" must be an email address.': '"{col}" måste vara en e-postadress.',
  'Wrong password': 'Fel lösenord',
  'added': 'lade till',
  'edited': 'ändrade',
  'deleted': 'raderade',
};

export function makeT(lang) {
  return (key, vars) => {
    let s = (lang === 'sv' && SV[key]) || key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
    return s;
  };
}
