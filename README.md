<div align="center">
  <img src="icons/icon.svg" width="96" alt="">

  # BusRouter SG

**Singapore Bus Routes Explorer** 🚌 🗺 🇸🇬
</div>

Explore bus stops and routes on the map for all bus services in Singapore, with realtime bus arrival times and per-bus-stop passing routes overview.

[**Website**](https://busrouter.sg/) &nbsp;&nbsp;&nbsp; [**Blog Post**](https://cheeaun.com/blog/2019/02/building-busrouter-sg/)

[![Screenshot of BusRouter SG](screenshots/screenshot-4.jpg)](https://busrouter.sg/)

[![Screenshot of BusRouter SG](screenshots/screenshot-5.jpg)](https://busrouter.sg/)

## ✨ Features

- **All** bus stops shown even in low zoom levels.
- **Full routes** display with all stops for every service.
- View all routes **passing through** a stop.
- Bus **arrival times** for every stop.
- **First/last timings** for all services.
- **Bus lanes** view that draws bus services as parallel lanes.

## 🕰 Previously

_Previously_ known as Singapore Bus Routes Explorer, abbreviated as 'SBRE' and _previously_ looks like this:

[![Screenshot of Singapore Bus Routes Explorer](screenshots/screenshot-1.png)](https://busrouter.sg/)

## Visualization mini-site

A separate mini-site showing **ALL** stops and routes on a map. All of them.

Check it out: [Visualization mini-site](https://busrouter.sg/visualization/) (⚠️ Uses a lot of bandwidth).

![](screenshots/visualization/screenshot-1.jpg)

## Bus lanes mini-site

A separate mini-site that draws bus services as parallel lanes on the map.

Check it out: [Bus lanes mini-site](https://busrouter.sg/lanes/).

Open a bus stop to see the lanes of every service that passes it. Open **Services** to pick bus services and compare their lanes.

## Technicalities

### Data

All data such as bus stops, services and routes are mostly _scraped_ from <https://www.lta.gov.sg/>, which means they are copyrighted by the [Land Transport Authority](https://www.lta.gov.sg/content/ltagov/en/terms-of-use.html).

They are available here: [cheeaun/sgbusdata](https://github.com/cheeaun/sgbusdata).

### Web App

The scripts for the web app:

- `npm start` - start server for development
- `npm run build` - build for production and deployment, in `./dist` folder.

### Localization

[![Crowdin](https://badges.crowdin.net/busrouter-sg/localized.svg)](https://crowdin.com/project/busrouter-sg)

**[➡️ Start translating ⬅️](https://crowdin.com/project/busrouter-sg)**

### Visualization

At least Node.js 14 is required.

The scripts to generate the data, in order:

1. `node visualization/build-routes.mjs`
   - Reads `data.busrouter.sg/v1/data/stops.min.json` and transform routes data with "levels" for 3D extrusion.
   - Generates `visualization/data/routes.json` and `visualization/data/levels.json` to be read by the `build-stops` script.
2. `node visualization/build-stops.mjs`
   - Reads `data.busrouter.sg/v1/data/stops.min.geojson` and _buffered_ into triangle polygons which will be 3D-extruded.
   - Generates `visualization/data/stops.3d.json`.

### Lanes

The scripts for the lanes mini-site:

- `npm run lanes-data` - fetch live stops, services and routes, then build and order both line graphs. Writes `lanes/data/lanes.json`, `lanes/data/untrimmed.bin.json` (Stops view) and `lanes/data/trimmed.bin.json` (Services view). This takes a few minutes.
- `npm test` - run the lane geometry and data packing tests.
- `node lanes/vendor/maplibre-gl-lanes/build.mjs` - rebuild the vendored `maplibre-gl-lanes` library. `npm start` and `npm run build` run this first.

The page loads `lanes.json` and only the graph it needs. It filters the precomputed graph to the visible services in the browser, so there is no route preprocessing or lane ordering at runtime.

The graph files contain binary data but use the `.bin.json` extension. Netlify compresses JSON assets with Brotli or gzip. It can serve `.bin` files as `application/octet-stream` without compression. The page reads the graph files with `arrayBuffer()`, so the extension does not change the format.

## 📜 License

Data © [LTA](http://www.mytransport.sg/content/mytransport/home/dataMall/termOfUse.html) © [OneMap](https://www.onemap.sg/legal/termsofuse.html) © [OSM contributors](https://www.openstreetmap.org/copyright). Everything else: [MIT](http://cheeaun.mit-license.org/)

## 🎤 Feedback

If you have any feedback, leave them on [Discussions](https://github.com/cheeaun/busrouter-sg/discussions) or tweet me [@cheeaun on Twitter](http://twitter.com/cheeaun).

## 🙇‍ Credits

- Inspired by [this tweet](https://twitter.com/mengwong/status/155511398653362177).
- Icon is from [The Noun Project](http://thenounproject.com/noun/bus/#icon-No97)
- Color scheme initially _inspired_ by [Gothere.sg](http://gothere.sg/)
- Thanks to Eddy Yanto for building the [iPad app](https://github.com/eddyyanto/SGBusRouter) until mid-2015.
