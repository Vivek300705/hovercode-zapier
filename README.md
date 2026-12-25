# Zapier app for Hovercode (unofficial sample)

A Zapier app for [Hovercode](https://hovercode.com) QR codes, short links and forms, built with Zapier's own platform package. Built from the public API docs by Vivek Kumar Sulaniya. Not affiliated with Hovercode or Zapier, and not published in Zapier's directory.

| | Name | What it does |
|---|---|---|
| Trigger | New Form Response | Starts a Zap when somebody completes a form. Each answer is a field with the question as its name |
| Trigger | New QR Code | Starts a Zap when a QR code is created |
| Action | Create QR Code | Static or dynamic, with a design template and folder. Returns links to the PNG and SVG files |
| Action | Update QR Code | Changes where a dynamic code leads, so printed codes keep working |
| Action | Create Short Link | With a slug of your choice |
| Search | Find QR Code | By link, name, short link or tag, with its scans |

- Workspaces, forms, templates and folders are picked from menus.
- If a code is made but its image links fail, the step still succeeds, so nobody runs it again and gets a second code.
- Hovercode's own message is shown when something is refused. At the rate limit, Zapier waits as long as Hovercode asks.

## Try it

```
npm install
npm test
```

To use it in your own Zapier account:

```
npm install -g zapier-platform-cli
zapier login
zapier register "Hovercode"
zapier push
```

## What is tested

`npm test` checks the app against Zapier's schema and runs every trigger, action and search through Zapier's test runner, against a local stand-in for Hovercode. It has not been run with a real token or uploaded to Zapier.

If the answer to a create step is lost and the step is run again, there can be a second code or link, because the API has no idempotency key.

MIT licence.
