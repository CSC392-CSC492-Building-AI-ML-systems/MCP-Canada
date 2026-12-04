"""Editorial selection and institutional references for Toronto photographs."""
import re

TTC = "https://www.ttc.ca/transparency-and-accountability/Operating-Statistics/Operating-Statistics---2025/Official-Opening-Dates"
TPL = "https://tpl.ca/about-the-library/library-history/"
CITY = "https://www.toronto.ca"
WATERFRONT = "https://www.waterfrontoronto.ca"
TOPICS = (
    (r"\b(line 5 eglinton|eglinton (crosstown|station line 5))\b", "Transportation", "Line 5 Eglinton",
     "Line 5 began introductory service in February 2026, linking Mount Dennis and Kennedy across Eglinton Avenue.",
     "https://www.ttc.ca/wheel-trans/newsletter/Access---Spring-2026", "2026-02-08"),
    (r"\b(finch west lrt|line 6 finch)\b", "Transportation", "Line 6 Finch West",
     "Line 6 began carrying passengers along Finch Avenue West in December 2025.",
     "https://www.ttc.ca/wheel-trans/newsletter/Access---Spring-2026", "2025-12-07"),
    (r"st\.? lawrence market", "Architecture", "St. Lawrence Market District",
     "The City redeveloped the North Market. Its first Saturday Farmers’ Market took place on April 5, 2025.",
     f"{CITY}/services-payments/venues-facilities-bookings/booking-city-facilities/st-lawrence-market/", "2025-04-05"),
    (r"\b514 cherry\b", "Transportation", "514 Cherry streetcar route",
     "The TTC launched the 514 Cherry service in June 2016, its first streetcar network extension since 2000.",
     "https://www.ttc.ca/news/2016/June/TTC-officially-launches-514-Cherry-streetcar-service", "2016-06-18"),
    (r"\bpostal station k\b", "Architecture", "Postal Station K",
     "Toronto designated the former post office at 2384 Yonge Street in 2015. The City approved its adaptive reuse as part of the site redevelopment.",
     "https://www.toronto.ca/legdocs/bylaws/2015/law0058.pdf", "2015"),
    (r"\bunion station\b", "Transportation", "Union Station",
     "The City’s Union Station revitalization expanded passenger circulation and added new concourses. The project concluded in July 2021.",
     f"{CITY}/services-payments/venues-facilities-bookings/booking-city-facilities/union-station/union-station-revitalization-milestones/", "2021-07"),
    (r"\b(scarborough (rt|rapid transit|centre station)|mccowan rt)\b", "Transportation", "Scarborough Rapid Transit",
     "The Scarborough RT linked Kennedy and McCowan. Rail service ended in 2023, and Scarborough Centre became a bus terminal.", TTC, "2023-07-24"),
    (r"\b(sheppard subway|don mills station|bessarion station|bayview station|leslie station)\b", "Transportation", "Sheppard subway",
     "These stations form part of the Sheppard subway, which opened from Sheppard–Yonge to Don Mills in November 2002.", TTC, "2002-11-22"),
    (r"\b(finch west|downsview park station|york university station|pioneer village station)\b", "Transportation", "Toronto-York Spadina Subway Extension",
     "The Toronto–York Spadina Subway Extension extended Line 1 north through York University in 2017.", TTC, "2017"),
    (r"\bfort[ _-]*york.*librar|fort york branch", "Libraries", "Fort York Branch",
     "Fort York opened in 2014 as Toronto Public Library’s 99th branch.", TPL, "2014"),
    (r"scarborough civic centre (branch|library)", "Libraries", "Scarborough Civic Centre Branch",
     "Toronto Public Library opened this building as its 100th branch in 2015.", TPL, "2015"),
    (r"\b(north york central library|toronto reference library)\b", "Libraries", "",
     "This branch is part of Toronto’s public library system. The library’s institutional history documents renovations and new services at these branches.", TPL, ""),
    (r"scarborough civic cent(re|er)", "Architecture", "Scarborough Civic Centre",
     "Completed in 1973, the building was designed by Raymond Moriyama as a shared civic and education facility for Scarborough.",
     f"{CITY}/legdocs/mmis/2026/ph/bgrd/backgroundfile-261436.pdf", ""),
    (r"\b(royal ontario museum|michael lee[ -]chin crystal)\b", "Architecture", "Royal Ontario Museum",
     "The Michael Lee-Chin Crystal opened in June 2007 as part of the museum’s expansion.",
     "https://www.rom.on.ca/about-rom", "2007-06"),
    (r"\brobarts common\b", "Libraries", "Robarts Common",
     "The University of Toronto formally opened this five-storey addition to Robarts Library in 2022.",
     "https://president.utoronto.ca/official-opening-of-robarts-common/", "2022"),
    (r"\bdaniels spectrum\b", "Community Development", "Daniels Spectrum",
     "Daniels Spectrum opened in 2012 as a community arts and cultural centre within the Regent Park revitalization.",
     "https://www.canada.ca/en/news/archive/2012/09/regent-park-celebrates-opening-daniels-spectrum.html", "2012-09-20"),
    (r"\bregent park\b", "Community Development", "Regent Park",
     "Toronto Community Housing and its partners have redeveloped Regent Park in phases, adding housing and community facilities.",
     "https://torontohousing.ca/building-construction-and-revitalization/revitalization/regent-park/regent-park-development", ""),
    (r"\bsugar beach\b", "Parks and Waterfront", "Canada’s Sugar Beach",
     "Sugar Beach converted a parking lot on Toronto’s former industrial waterfront into a public park in 2010.",
     f"{WATERFRONT}/our-projects/canadas-sugar-beach", "2010-08-09"),
    (r"\bcorktown common\b", "Parks and Waterfront", "Corktown Common",
     "The western part of this park opened in 2013 as part of the West Don Lands redevelopment and connects to the Don River trail system.",
     f"{WATERFRONT}/sites/default/files/2022-06/corktown-common-fact-sheet-june-2014---final-1.pdf", "2013"),
)

# For photos outside the named milestones, require evidence of a recognizable civic
# place or form of development in the description. These describe the image's
# educational value and do not assign dates to events.
SUBJECTS = (
    ("Transportation", r"\b(ttc|streetcar|subway|go train|go transit|railway station|rail corridor|rapid transit)\b",
     r"\b(station|terminal|platform|line|route|street|avenue|track|loop|intersection|extension|concourse|at|approach|along)\b",
     "Documents Toronto’s transit infrastructure or how public transit operated in the streets at the time of the photograph."),
    ("Libraries", r"\b(library|libraries|robarts)\b", None,
     "Documents a library building, its public space, or its place on a campus."),
    ("Education", r"\b(university|campus|college|public school|secondary school|middle school|collegiate|junior school|polytechnic|school building|school entrance)\b", None,
     "Documents an educational institution and the built form of its school or campus."),
    ("Community Development", r"\b(regent park|daniels spectrum|cityplace|neighbourhood revitalization|housing development|community centre|community center|community housing|community recreation centre|public housing|neighbourhood streetscape)\b", None,
     "Records the built environment of a Toronto housing development, neighbourhood, or community facility."),
    ("Parks and Waterfront", r"\b(parkette|public square|harbourfront|waterfront|high park|river trail|island ferry|humber bay park|don valley|grenadier pond|all[aà]n gardens|cloud gardens|public park|toronto islands?)\b", None,
     "Shows a public landscape, shoreline, or open space and how it was used when photographed."),
    ("Culture and Historical Events", r"\b(nuit blanche|pan am games|pan american games|toronto international film festival|caribana|taste of lawrence|world pride|worldpride|canadian national exhibition)\b", None,
     "Provides a contemporary view of a named Toronto cultural event or exhibition."),
    ("Architecture", r"\b(cn ?tower|city hall|civic centre|royal ontario museum|art gallery of ontario|galleria italia|gooderham|casa loma|st\. lawrence market|financial district|skyline|construction|demolition|building exterior|historic building|facade|façade|church|theatre|tower|block \d|shopping mall|shopping centre|hospital|courthouse|government building|market hall|public facility|arts centre|aquatic centre|recreation centre|rogers cent(re|er)|cabbagetown\s*streetscape)\b", None,
     "Documents a recognizable part of Toronto’s built environment or a stage in its construction."),
)
UNSUITABLE = re.compile(r"\b(aerial|satellite|aircraft|portrait|cosplay|headshot|diagram|logo|screenshot|action figure|car show)\b", re.I)


def photo_context(photo):
    if photo["provider"] != "Wikimedia Commons" or UNSUITABLE.search(photo["title"]):
        return None
    subject = f'{photo["title"]} {photo["description"][:500]}'
    context = None
    if photo.get("context", {}).get("coordinatePrecision") == "depicted facility location":
        category = photo["context"].get("poiCategory")
        labels = {"library": "Libraries", "school": "Education", "cultural_space": "Culture and Historical Events"}
        if category in labels:
            context = dict(category=labels[category], location=photo["context"]["location"],
                           significance="Records the appearance of this public facility at the time of the photograph.",
                           evidenceUrl="", eventDate="")
    for pattern, category, location, significance, source, event in TOPICS:
        if re.search(pattern, subject, re.I):
            context = dict(category=category, location=location or photo["title"],
                           significance=significance, evidenceUrl=source, eventDate=event)
            break
    if context is None:
        for category, pattern, corroboration, significance in SUBJECTS:
            if re.search(pattern, subject, re.I) and (not corroboration or re.search(corroboration, subject, re.I)):
                context = dict(category=category, location=photo["title"],
                               significance=significance, evidenceUrl="", eventDate="")
                break
    if context is not None:
        footprint = photo["id"] in {"commons-1819765", "commons-1819782"}
        context.update(photographer=photo["attribution"],
                       coordinateSource=f"{CITY}/services-payments/venues-facilities-bookings/booking-city-facilities/civic-centres/"
                       if footprint else photo["source_url"],
                       coordinatePrecision="building location" if footprint else "source geotag",
                       coordinateConfidence="high" if footprint else "provider-reported")
        context.update({key: value for key, value in photo.get("context", {}).items()
                        if key in ("photographer", "coordinateSource", "coordinatePrecision", "coordinateConfidence", "location")
                        and value})
    return context
