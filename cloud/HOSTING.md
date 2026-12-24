# Hosting Happify

The full tutorial with pictures, the admin page and the limits are in the [README](../README.md#setup).

## Only for the local version: get your friends' songs

Run this on the computer that has your `config.json` and `songs.json`.

    export HAPPIFY_URL=https://happify.<you>.workers.dev
    export OWNER_KEY=your-owner-key
    npm run pull
    npm run sync

In Windows PowerShell, replace the two `export` lines with `$env:HAPPIFY_URL="..."` and `$env:OWNER_KEY="..."`.

