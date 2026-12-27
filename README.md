# Gitagotchi

[![CI](https://github.com/sarawagh27/gitagotchi/actions/workflows/ci.yml/badge.svg)](https://github.com/sarawagh27/gitagotchi/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/sarawagh27/gitagotchi?label=release)](https://github.com/sarawagh27/gitagotchi/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A pixel pet for your GitHub profile. Your commits, pull requests and issues raise it from an egg, and how you work decides what it becomes.

**[Try it with any username →](https://gitagotchi.vercel.app/)**

[![The live demo, showing a Code Builder pet above a 90-day activity timeline](docs/demo.png)](https://gitagotchi.vercel.app/)

This is my own pet, redrawn from my activity every few hours:

<img src="https://raw.githubusercontent.com/sarawagh27/gitagotchi/pet/assets/pet.svg" alt="Sara's Gitagotchi card" width="540">

- **One line to set up.** Paste it into your profile README and you're done.
- **No guilt.** The pet never dies or starves. If you take a break, it naps.
- **No runtime dependencies.** The engine, the pixel art and the GitHub client are plain TypeScript.

## Get your own

Paste this into your profile README, with your username in both places:

```markdown
[![My Gitagotchi](https://gitagotchi.vercel.app/api?user=YOUR_USERNAME)](https://gitagotchi.vercel.app/?user=YOUR_USERNAME)
```

The pet is drawn from your last 90 days of public activity and refreshes every few hours. Add any of these to the image address, joined with `&`:

| Option  | Values                                                  | Default |
| :------ | :------------------------------------------------------ | :------ |
| `style` | `card`, `mini` (pet and level), `sprite` (just the pet) | `card`  |
| `name`  | 1–16 letters or numbers, such as `Pixel`                | `Nova`  |
| `tz`    | When your day starts, such as `Asia/Kolkata`            | `UTC`   |

## Keep it in your own repo

This version remembers everything since it hatched, not just 90 days, and needs no outside server: a scheduled GitHub Action updates it.

1. Click **[Use this template](https://github.com/sarawagh27/gitagotchi/generate)**, name the repository `gitagotchi` and keep it public. Don't fork: GitHub turns off scheduled workflows in forks.
2. In your new repository, open **Actions → Gitagotchi → Run workflow**. Your own egg hatches, and after that it updates by itself.
3. Paste one of these into your profile README, with your username in place of `YOUR_USERNAME`.

**Small pet with its level**

```markdown
<p align="center">
  <a href="https://github.com/YOUR_USERNAME/gitagotchi">
    <img src="https://raw.githubusercontent.com/YOUR_USERNAME/gitagotchi/pet/assets/pet-mini.svg" alt="Gitagotchi" width="130">
  </a>
</p>
```

**Just the pet, on a transparent background**

```markdown
<p align="center">
  <a href="https://github.com/YOUR_USERNAME/gitagotchi">
    <img src="https://raw.githubusercontent.com/YOUR_USERNAME/gitagotchi/pet/assets/pet-sprite.svg" alt="Gitagotchi" width="105">
  </a>
</p>
```

**Full card with your numbers**

```markdown
<p align="center">
  <a href="https://github.com/YOUR_USERNAME/gitagotchi">
    <img src="https://raw.githubusercontent.com/YOUR_USERNAME/gitagotchi/pet/assets/pet.svg" alt="Gitagotchi Card" width="540">
  </a>
</p>
```

### Optional settings

Set these under **Settings → Secrets and variables → Actions → Variables**:

| Variable       | Default | What it does                                                          |
| :------------- | :------ | :-------------------------------------------------------------------- |
| `PET_NAME`     | `Nova`  | Your pet's name. Set it before the first run.                         |
| `PET_TIMEZONE` | `UTC`   | When your day starts and ends, as an IANA name such as `Asia/Kolkata` |

### Good to know

- Only **public** activity counts, unless you add your own token as a secret named `GITAGOTCHI_TOKEN`.
- GitHub shares only recent activity, so a new pet starts from there and not from your full history.
- GitHub can run scheduled workflows late, so an update may take longer than 3 hours.
- If the workflow can't save the pet, open **Settings → Actions → General** and allow **Read and write permissions**.

## What it can become

![All eight pets: Egg, Sprout, Code Builder, Shipwright, Night Owl, Grand Architect, Fleet Admiral and Void Walker](docs/evolution.svg)

At level 5 the pet takes one of three paths, and at level 20 it reaches that path's final form. If your habits change, so does the path.

| Your activity                                              | Level 5      | Level 20        |
| :--------------------------------------------------------- | :----------- | :-------------- |
| Mostly commits                                             | Code Builder | Grand Architect |
| At least 25% pull requests                                 | Shipwright   | Fleet Admiral   |
| At least 25% closed issues or commits from midnight to 5am | Night Owl    | Void Walker     |

<details>
<summary><strong>XP and achievements</strong></summary>

Reaching level _n_ takes 25 × _n_ × (_n_ − 1) XP. Daily limits mean a hundred tiny commits earn no more than ten.

| Action              |        XP | Counted per day |
| :------------------ | --------: | --------------: |
| Commit              |        10 |              10 |
| Pull request opened |        25 |               4 |
| Pull request merged |        50 |               4 |
| Issue opened        |         5 |               5 |
| Issue closed        |        20 |               3 |
| Repository created  |        75 |               2 |
| Streak day          |        10 |               1 |
| Streak milestone    | 50 – 1000 |               1 |

Milestones are 7, 30, 100 and 365 days. Each achievement adds 25 XP. Four of them also give the pet something to wear: a red sash (Week Warrior), a gold medal (Centurion), a lantern (Night Owl) and a flag (First Merge).

| Achievement  | How to unlock it     | Achievement     | How to unlock it                    |
| :----------- | :------------------- | :-------------- | :---------------------------------- |
| First Commit | Make a commit        | Centurion       | 100 commits                         |
| First PR     | Open a pull request  | Repo Collector  | Create 10 repositories              |
| First Merge  | Merge a pull request | Night Owl       | 5 commits between midnight and 5am  |
| Warming Up   | 3-day streak         | Weekend Warrior | Active on a Saturday and the Sunday |
| Week Warrior | 7-day streak         | PR Machine      | Open 25 pull requests               |
| Unstoppable  | 30-day streak        | Bug Hunter      | Close 10 issues                     |

</details>

## How it works

```mermaid
flowchart LR
  A[GitHub API] --> B[Activity events] --> C["simulate()"]
  D[(pet.json)] --> C
  C --> D
  C --> E[SVG card]
```

`simulate()` is a pure function: the saved pet, new activity and the current time go in, and the next pet comes out. That shaped most of the project:

- **Everything shares one engine.** The demo and the one-line pets replay 90 days by calling `simulate()` once per day. A test checks that this gives the same XP, totals and streak as a single run.
- **Running it twice is safe.** The pet remembers which events it has counted, and the same pet always draws the same SVG, so a run with nothing new makes no commit.
- **Counting commits took some work.** GitHub no longer says how many commits a push contains. The Action compares the before and after of each push, ten at a time, and counts each commit once even if it is pushed to several branches.
- **Private work stays private.** The server's token could reveal more than a visitor should see, so it asks GitHub for public activity only. A test checks this.
- **Strangers can fake commits.** Anyone can publish commits under your name, even dated 2060. Pets count only what GitHub credits to you in its contribution graph, within the last 90 days.

| Path                                           | What's there                    |
| :--------------------------------------------- | :------------------------------ |
| [`src/simulation.ts`](src/simulation.ts)       | The engine                      |
| [`src/pet/mechanics.ts`](src/pet/mechanics.ts) | Levels, XP, streaks and moods   |
| [`src/github/`](src/github)                    | API client and activity parsing |
| [`src/svg/`](src/svg)                          | Pixel art and card drawing      |
| [`api/index.ts`](api/index.ts)                 | The one-line pet server         |
| [`site/`](site)                                | The live demo                   |

## Run it locally

You need Node.js 22.12 or newer.

```bash
git clone https://github.com/sarawagh27/gitagotchi.git
cd gitagotchi
npm install

npm run site   # the live demo page and pet server
npm run dev    # draw a sample pet to out/demo.svg
npm run check  # types, lint, formatting, tests and demo build
```

The demo and one-line pets count commits from your contribution graph, so their numbers can differ from a pet that updates on a schedule.

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © [Sara Wagh](https://github.com/sarawagh27)
