# Sunbird Lanka Tours website

The website for **sunbirdtours.lk** — 33 pages, built from simple text files.
You edit the text files; GitHub turns them into the website automatically.

## Where things are

| To change… | Edit this file |
|---|---|
| Phone, email, address, social links, form key | `content/settings.txt` |
| The menu | `content/menu.txt` |
| A tour (text, itinerary, FAQ, photo) | `content/tours/<tour-name>.md` |
| A destination | `content/destinations/<place>.md` |
| A blog post | `content/posts/<date>-<title>.md` |
| Home, About, MICE, Contact and other pages | `content/pages/<page>.md` |
| Guest reviews | `content/testimonials.txt` |
| Partner logos | `content/partners.txt` |
| Vehicles for hire | `content/vehicles.txt` |
| Old web addresses → new pages | `content/redirects.txt` |
| Photos | `static/img/…` |
| Colours and layout | `static/css/site.css` |

## The admin panel (the easy way)

Everything in the table above, apart from colours and layout, can also be changed in the admin panel:
tours with their days and photos, destinations, photos, reviews, logos, vehicles, settings and blog posts.
Photos are shrunk automatically when you upload them, so the site stays fast.

Everyone signs in with their **own email and password** (the team is kept in the inquiry box on
Cloudflare, see below). The first account is made with the setup code; after that, add people on the
**Team** page. Nobody needs a GitHub key.

**On your own computer:**

```
python admin.py
```

The panel opens at <http://localhost:8090/admin/>. Saving writes straight into the files in this folder
and rebuilds the site at once, so you can check it at <http://localhost:8090/>. To put the changes online,
upload them to GitHub as usual (GitHub Desktop: **Commit**, then **Push**).

**On the live website**, at `sunbirdtours.lk/admin/` (or `sunbirdlankatours.github.io/Website/admin/` before the
domain switch). Saving goes through the inquiry box, which saves the change to GitHub with its own GitHub
key (the `GITHUB_TOKEN` secret, see below), and the website updates about a minute later.

The repository it saves to is `GITHUB_REPO` in `worker/wrangler.toml` (and `admin_repo:` in `content/settings.txt`).
If you also edit files on your computer, **pull** in GitHub Desktop before you start, so you have the
changes made in the panel.

## Editing on github.com

1. Open the file on github.com and click the ✏️ pencil.
2. Change the text and click **Commit changes**.
3. About a minute later the website is updated.

### How the text files work

Each page starts with a few settings between `---` lines (title, photo, short summary),
followed by the text:

```
## A heading
### A smaller heading
Normal paragraph text. **Bold words** and *italic words*.
- a bullet point
[Link text](/contact-us/)
[Button text](/contact-us/#plan){.btn}
![Photo description](/img/tours/photo.jpg)
~ A line in the handwritten script style
```

- Several photos on one line become a photo row.
- `{{testimonials}}`, `{{tours:bespoke}}`, `{{form}}` and similar lines insert ready-made blocks.
- `::: band` … `:::` makes a full-width section (`::: band mist` gives it a light blue background).

### Adding a tour

Copy an existing file in `content/tours/`, rename it (the file name becomes the web address,
e.g. `kandy-day-tour.md` → `sunbirdtours.lk/kandy-day-tour/`), change the text and photo,
and add it to `content/menu.txt` if it should appear in the menu.

### Adding a photo

On github.com open `static/img/tours` (or another folder) → **Add file → Upload files**.
Use JPG photos around 1600 px wide or smaller. Then use `/img/tours/your-photo.jpg` in the text.

## Where trip letters and forms go

A letter or form sent from the website goes two ways at once. Either one arriving is enough:

- **Into the admin panel** (Inquiries) and the SunBird app, through the inquiry box on Cloudflare (next section).
  The inquiry box also **emails each letter to sunbirdlankatours@gmail.com** (`worker/src/mail.js`, through
  Cloudflare Email Routing; Reply answers the traveller). That Gmail must stay a verified destination address
  in Cloudflare → Email → Email Routing.
- **Optionally by email** through Web3Forms as well. Go to <https://web3forms.com>, enter `letstravel@sunbirdtours.lk`,
  get the free **Access Key** by email and put it in `content/settings.txt` on the `web3forms_key:` line.

With neither, the forms ask visitors to email or WhatsApp you instead.

## The inquiry box on Cloudflare (one time)

The inquiry box is a small Cloudflare Worker (the `worker/` folder). It keeps the letters, and the
team's emails and passwords, in a free D1 database. The website itself can be hosted anywhere
(GitHub Pages now, Hostinger later): it only needs the inquiry box's address. Free, no card needed.

1. **Storage & Databases → D1 SQL Database → Create**, name it `sunbird-inquiries`.
2. **Workers & Pages → Create → Start with Hello World**, give it a name and **Deploy**. Note its
   address, ending in `.workers.dev`.
3. Open the Worker → **Bindings → Add binding → D1 database**: variable name `DB`,
   database `sunbird-inquiries` (tick **Use production value** for previews) → **Add Binding**.
4. Open the Worker → **Settings → Variables and Secrets → Add**: type **Secret**, name `SETUP_CODE`,
   and a value only you know (8 characters or more). It is used to make the first account, and
   to set a new password when one is forgotten.
5. A GitHub key for saving the website: on github.com (the account that owns the repository) open
   **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   Repository access: **Only select repositories** → `Website`. Repository permissions:
   **Contents: Read and write** and **Actions: Read-only**. Copy it, and add it to the Worker like the
   setup code: type **Secret**, name `GITHUB_TOKEN`. When it runs out, make a new one the same way.
6. Put the Worker's address in `content/settings.txt` on the `inquiry_api:` line.
7. Send the code to the Worker (from the `worker` folder, on a computer with Node.js 22 or newer):
   `npx wrangler login` once, then `npx wrangler deploy`. The first time, put the database's id
   (Cloudflare shows it on the D1 page, or `npx wrangler d1 list`) in `worker/wrangler.toml`.
8. Open the admin panel → **First time, or forgot your password?**, type the setup code,
   your name, email and a password. Then add the rest of the team on the **Team** page.

How it works:

- Anyone can send a letter; only someone signed in can read them. The tables make themselves on first use.
- Signed-in team members can read and save the website's texts and photos (`content/` and `static/img/`)
  through it; it can't change anything else. Each save is one commit, with that person as its author.
- It takes letters only from the site's own addresses (`sunbirdtours.lk`, the GitHub test site and
  `localhost`); more can be added as `ALLOWED_ORIGINS` in the Worker's settings.
- At most 10 letters an hour from one connection. After 8 wrong passwords in 15 minutes, that
  connection has to wait 15 minutes.
- Passwords are kept scrambled (PBKDF2), never as typed. A sign-in lasts 30 days on a device.
- Changing a password signs out that person's other devices. Removing someone signs them out at once.

Photos: when Pillow is installed (`pip install pillow`),
the build makes smaller WebP copies of every photo in `/imgv/`, in several widths for the big ones,
so phones download phone-sized photos. The text files keep using the normal `/img/...jpg` names.

## The live chat

The chat card on every page (the sun in the corner, `chat_box: on` in `content/settings.txt`) is live
when `inquiry_api:` is set: travellers' messages go to the inquiry box, the team's phones ring, and the
team answers in the SunBird app (Android, `team-app/`). The code is `worker/src/chat.js`, `desk.js` and
`ring.js`, and the card's side is in `static/js/site.js`. Trip letters and enquiry forms show in the app too:
a new one gives every team phone a notification, and the number on the app icon counts those still marked New.

- **A traveller writes.** First they give their name and an email or WhatsApp number (the chat
  server refuses a new chat without them). The first message starts the chat. Their browser keeps the
  chat's key for 7 days, so an answer that comes later still shows when they come back.
- **The phones ring like a call.** A new chat rings every team phone, with a full call screen, until
  someone picks it up. More messages
  before anyone answers give a short ding; once someone answers, only their phone dings. Opening or
  answering a chat stops the other phones ringing. Only "ring, chat 12" goes through Google
  (Firebase); the words stay in our own database.
- **Answers arrive at once** on a live line (the "doorbell", a Cloudflare Durable Object). If a live
  line can't open, the card asks for news every 4 seconds while it is open.
- **Nobody in?** Outside office hours (`hours:` in settings), or when nobody has answered after
  3 minutes, the card says the answer will also reach their email or WhatsApp.
- **Limits:** 1,000 characters a message; 3 new chats an hour from one connection (60 from everyone);
  40 messages in 10 minutes in one chat. Only the site's own addresses can use it. Chats are deleted
  a year after their last message.

To switch the ringing on (once): in the Firebase console, make a project (Analytics off) and add an
Android app to it. Then **Project settings → Service accounts → Generate new private key**, and add
the whole downloaded file's contents to the Worker as a secret called `FCM_SERVICE_ACCOUNT`, the same
way as `SETUP_CODE`. Never put that file in this folder or on GitHub. The doorbell needs a deploy with
wrangler (`npx wrangler deploy` in `worker`); the Cloudflare dashboard's Edit code can't add it.

## Business profile (for travel agents)

Admin panel → **Business profile**: the six pages about Sunbird that go to travel agents, as one link
(sunbirdtours.lk/profile) and as a PDF. Change the words there and both change about a minute later. The phone
numbers, reviews, tours and map come from the rest of the site. `business_profile.py` makes the page and has Chrome
print the PDF; its words are in `content/profile/business-profile.md`, its looks in `static/css/profile.css`. It is
kept out of the menu, the sitemap and Google.

## Client trips (itinerary links and thank-you cards)

Admin panel → **Client trips** keeps one page per booked client: their details and dates, the itinerary
link, and after the trip a thank-you card. The list sorts them by where they are: **Coming up**, **On tour
now**, **Finished**, and **To thank** (the trip is over and nobody has sent them the card yet; the home
page shows how many). Open an inquiry and click **Make a client trip** to start one with the letter's
name, phone, tour and dates already filled in. The code is `worker/src/trips.js` and `worker/src/thanks.js`;
the admin side is in `static/admin/admin.js` (the card is drawn by `static/admin/card.js`, from the sketch
in `sketches/thank-you-card`).

**The itinerary.** Drop the client's PDF on their trip and send the link (`sunbirdtours.lk/itinerary/k7m2x9pqrs`)
on WhatsApp. The client sees the Sunbird logo for a moment, then the PDF itself, page after page, with only
a small round save button. PDF.js (`static/js/pdfjs-*`, by Mozilla) draws the pages, so it shows the same on
Android and in WhatsApp's own browser too.

**The thank-you card.** On a finished trip: **Make the card** → upload photos of the guests, write a few words,
**Save**. They get a page of their own with the same key (`sunbirdtours.lk/thanks/k7m2x9pqrs`): the photos as a
slideshow, the card's words, buttons to review us on Tripadvisor and Google, and our links. WhatsApp's link
preview shows the card. The card can also be downloaded as a picture (for WhatsApp, or 5 × 7 in for print).
**Send on WhatsApp** on the trip page marks them thanked. The Google button's link is `google_review` in
Settings.

- **Nothing of the clients is in this repository** (it is public). The PDFs and photos are kept in Cloudflare
  Workers KV (the space `sunbird-trips`: free, no card needed); the details and the card's words in the inquiry
  box's database. The website's own photos can go on a card too; the guests' photos never go to the website.
- **Changed the plan?** Open the trip → **Itinerary** → drop the new PDF. The link stays the same.
- **Opened 3 times** counts the client's visits (and the review buttons tapped on the card's page); WhatsApp's
  link preview and the team's own **See their page** visits aren't counted.
- **Switch off** the link (or **Take their page down**) shows "put away" with a WhatsApp button.
  **Put away** deletes a trip's PDF and photos to free space but keeps its details. **Delete** removes it all.
- The links are long and random, so nobody can guess one, and Google is told not to list them.
- Up to 25 MB a PDF and 20 photos a card, and 1 GB for everything (the page shows how much is used). Put away
  trips that are over when it fills up. A PDF saved in Word with **Minimum size** opens fastest on a phone.

Setting it up (once):

1. In `worker`: `npx wrangler kv namespace create sunbird-trips`, and put the id it prints under
   `[[kv_namespaces]]` (binding `TRIPS`) in `wrangler.toml`.
2. `npx wrangler deploy` in `worker`. `wrangler.toml` already has the route that sends
   `sunbirdtours.lk/itinerary/*` and `sunbirdtours.lk/thanks/*` to the Worker; the rest of the address stays
   the website.
   (Not `/trip/`: those are old WordPress tour addresses that redirect to the new tours.)

## Publish on Cloudflare Pages (one time)

Every push builds the site on GitHub (`.github/workflows/publish.yml`) and sends it to Cloudflare Pages.
A push to `main` goes live; a push to any other branch gets its own preview address.

1. **Cloudflare key:** dash.cloudflare.com → your profile → **API Tokens → Create Token → Custom token**,
   permission **Account → Cloudflare Pages → Edit**, for your account. Copy the token.
2. **Account ID:** shown on the Cloudflare dashboard home (Account details), or in the address bar.
3. **GitHub:** the repository → **Settings → Secrets and variables → Actions → New repository secret**:
   `CLOUDFLARE_API_TOKEN` (the token) and `CLOUDFLARE_ACCOUNT_ID` (the ID).
4. Push anything (or **Actions → Publish website → Run workflow**). The first run makes the Cloudflare
   project `sunbirdtours` and puts the site at its `….pages.dev` address (kept out of Google by `static/_headers`).
5. **Go live:** Cloudflare → **Workers & Pages → sunbirdtours → Custom domains** → add `sunbirdtours.lk`
   (and `www.sunbirdtours.lk`). Cloudflare points the domain at the site itself.
   **Don't touch the MX / email records.**

The build also writes `_redirects`, so the old WordPress addresses answer with a real 301.

The site went live this way on 2026-11-26. The old GitHub Pages test address
(`sunbirdlankatours.github.io/Website/`) is no longer published. `build.py` can still build for a sub-folder
with `SITE_BASE_PATH=/Website`, should a test address in a sub-folder ever be needed again.

## Preview on your own computer (optional)

```
python build.py
python -m http.server 8000 --directory _site
```

Then open <http://localhost:8000>.

To try the inquiry box on your own computer, run it with `npx wrangler dev --var SETUP_CODE:try-it-out`
in the `worker` folder (it keeps its own test database), and build with
`INQUIRY_API=http://localhost:8787` so the site and the admin panel use it.
