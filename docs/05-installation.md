# Installation

How to run Obelus on your own computer. For a public server, see [deployment](08-deployment.md).

Tested on Linux: the tests run with Node.js 22, the container with Node.js 24. The steps for Windows are the same, and
nothing has to be compiled. The build and the server also ran with the Windows version of Node.js, but in Wine, which only
imitates Windows. See [test results](12-test-results.md#windows).

## What you need

| | |
| --- | --- |
| Computer | Windows 11, macOS or Linux. Development uses about 460 MB of memory, so 8 GB is plenty |
| Disk | 400 MB |
| Program | [Node.js](https://nodejs.org) 22.18 or newer. The LTS version is right |

On Windows, this installs Node.js:

```
winget install OpenJS.NodeJS.LTS
```

Close and open the terminal afterwards, and check with `node --version`.

## Start it

1. Unpack the project, and open the folder in VS Code (**File, Open Folder**).
2. Open a terminal (**Terminal, New Terminal**) and install the packages. This takes less than a minute:

   ```
   npm install
   ```

3. Start the server and the web app:

   ```
   npm run dev
   ```

4. Open **http://localhost:4610**. The website is at this address, the app is at http://localhost:4610/app.
5. Create an account with any address, for example `me@example.com`, and choose "Look around with sample invoices".

Stop it with <kbd>Ctrl</kbd>+<kbd>C</kbd>. Changes to the code appear by themselves.

No settings are needed. The database, the files and a key for encryption are created in the folder `data`. Delete that
folder to start from zero.

## Where are the emails?

Without a mail server, every message is saved as a page in `data/outbox`. Open the file in a browser and click the link
in it, for example to confirm your address.

## Try it with files

```
npm run samples
```

This writes 87 made-up invoices and two price lists to the folder `samples`. Create your own company in the app, drop in
the folder `samples/invoices`, and import the price list for Oststern Mühle.

## Run it like in production

```
npm run build
npm start
```

This is the version customers get: compressed files and strict security headers. It runs at http://localhost:4600 and
uses the same data.

## When something does not work

| What you see | What to do |
| --- | --- |
| `running scripts is disabled on this system` (Windows PowerShell) | Use the Command Prompt instead: in VS Code, click the arrow next to **+** in the terminal. Or write `npm.cmd` instead of `npm` |
| `Port 4610 is already in use` | Another copy is running. Stop it, or choose another port with the environment variable `WEB_PORT` |
| `EADDRINUSE ... 4600` | The same for the server. Close the other terminal |
| `Migration ... was changed after it ran` | Your database comes from another version of the project. Delete the folder `data`, or restore the old file |
| `npm install` wants to compile something | The file `.npmrc` is missing. It belongs next to `package.json` |
| The page stays empty | Use a current version of Chrome, Edge, Firefox or Safari |
