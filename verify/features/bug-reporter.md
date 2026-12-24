# Bug reporter removal

## Setup

```sh
yv iso up
yv iso seed
```

## Cleanup

```sh
yv iso down
```

## Recipes

### reporter-removed

The retired screenshot control and its switch stay gone, even for a browser
with the legacy preference enabled.

```sh
yv drive 'session:{{sid_echo}}' --steps '[{"eval":"localStorage.setItem(\"yard.bugReporter\", JSON.stringify({on:true}))"},{"reload":true},{"expect":"label:Message"},{"expect":"role:button:Report a bug","count":0},{"expect":"css:[data-bug-reporter]","count":0},{"shot":"composer"}]'
yv drive settings --steps '[{"expect":"role:heading:Bottom bar"},{"expect":"role:switch:Bug reporter","count":0},{"expect":"role:button:Report a bug","count":0},{"shot":"settings"}]'
```
