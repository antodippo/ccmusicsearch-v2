package com.antodippo.ccmusicsearch

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.net.URI
import java.time.LocalDate

class SearchPageTest {

    private fun result(
        title: String = "a song",
        author: String = "an author",
        duration: Int = 120,
        bpm: Int = 0,
        tags: String = "",
        date: String = "2020-04-01",
        license: CCLicense = CCLicense.CC_BY,
        service: SearchService = SearchService.JAMENDO,
        popularity: Long? = null
    ) = SearchResult(
        author = author,
        title = title,
        duration = duration,
        bpm = bpm,
        tags = tags,
        date = LocalDate.parse(date),
        externalLink = URI.create("https://example.org/track"),
        license = license,
        service = service,
        popularity = popularity
    )

    private fun pageOf(vararg results: SearchResult) = SearchPage.from("jazz", results.toList())

    private fun songOf(result: SearchResult) = pageOf(result).results.first()

    @Test
    fun testItTellsAFirstVisitApartFromASearchThatFoundNothing() {
        val firstVisit = SearchPage.from(null, emptyList())
        assertFalse(firstVisit.hasQuery)
        assertFalse(firstVisit.hasResults)
        assertEquals("", firstVisit.q)

        val foundNothing = SearchPage.from("jazz", emptyList())
        assertTrue(foundNothing.hasQuery)
        assertFalse(foundNothing.hasResults)
    }

    @Test
    fun testItTitlesEachOfTheThreeThingsThePageCanBe() {
        // The landing page is the only one search engines index, so it is the only one whose
        // title has to carry what the site is rather than what was typed.
        assertEquals(
            "Free Creative Commons Music Search — CCMusic Search",
            SearchPage.from(null, emptyList()).pageTitle
        )
        assertEquals(
            "No Creative Commons music found for “jazz”",
            SearchPage.from("jazz", emptyList()).pageTitle
        )
        assertEquals("“jazz” — free Creative Commons music", pageOf(result()).pageTitle)
    }

    @Test
    fun testItDescribesWhatTheSearchActuallyFound() {
        val page = SearchPage.from(
            "jazz",
            listOf(result(service = SearchService.JAMENDO), result(service = SearchService.CCMIXTER))
        )

        assertEquals(
            "2 Creative Commons results for “jazz” across 2 sources. Filter by licence, length " +
                "and BPM, and check what each track allows before you use it.",
            page.metaDescription
        )

        // Singular reads as badly in a description as it does on the page itself.
        assertTrue(pageOf(result()).metaDescription.startsWith("1 Creative Commons result for"))

        assertTrue(SearchPage.from(null, emptyList()).metaDescription.startsWith("Search Jamendo,"))
        assertTrue(SearchPage.from("jazz", emptyList()).metaDescription.startsWith("No Creative Commons music matched"))
    }

    @Test
    fun testItPutsTheQueryIntoTheTitleWithoutInterpretingIt() {
        // These land in a <title> and in a content="…" attribute. Mustache escapes on the way
        // out, so what is stored is the raw query — the escaping is not this class's job, and
        // double-escaping here would show up as &amp;quot; on the page.
        val page = SearchPage.from("\"><script>", emptyList())

        assertEquals("No Creative Commons music found for “\"><script>”", page.pageTitle)
    }

    @Test
    fun testItFormatsDurationsAsMinutesAndSeconds() {
        assertEquals("4:52", songOf(result(duration = 292)).durationLabel)
        assertEquals("0:07", songOf(result(duration = 7)).durationLabel)
        // Archival uploads run long enough to need the hour.
        assertEquals("1:02:03", songOf(result(duration = 3723)).durationLabel)
    }

    @Test
    fun testItShowsADashRatherThanAZeroForFiguresTheServiceNeverSent() {
        assertEquals("96", songOf(result(bpm = 96)).bpmLabel)
        assertEquals("—", songOf(result(bpm = 0)).bpmLabel)

        // The Internet Archive reports no length; "0:00" would read as a real one.
        assertEquals("—", songOf(result(duration = 0)).durationLabel)
    }

    @Test
    fun testItSplitsTagsWhicheverWayTheServiceJoinedThem() {
        // ccMixter joins on a bare comma, the others on a comma and a space.
        assertEquals(listOf("dance", "pop", "house"), songOf(result(tags = "dance,pop,house")).tagList)
        assertEquals(listOf("drone", "folk"), songOf(result(tags = "drone, folk")).tagList)

        val noTags = songOf(result(tags = ""))
        assertEquals(emptyList<String>(), noTags.tagList)
        assertFalse(noTags.hasTags)
    }

    @Test
    fun testItDropsRepeatedTagsAndKeepsTheRowFromOverflowing() {
        val song = songOf(result(tags = "jazz, jazz, piano, a, b, c, d, e, f, g"))

        assertEquals(listOf("jazz", "piano", "a", "b", "c", "d", "e"), song.tagList)
    }

    @Test
    fun testItNamesPopularityAfterWhateverTheServiceActuallyCounts() {
        assertEquals(
            "1,242 ratings",
            songOf(result(service = SearchService.CCMIXTER, popularity = 1242)).popularityLabel
        )
        assertEquals(
            "9,483 downloads",
            songOf(result(service = SearchService.INTERNETARCHIVE, popularity = 9483)).popularityLabel
        )

        // Jamendo exposes no popularity counter, so the row says so rather than showing a zero.
        val unranked = songOf(result(service = SearchService.JAMENDO, popularity = null))
        assertEquals("no popularity signal", unranked.popularityLabel)
        assertFalse(unranked.hasPopularity)
    }

    @Test
    fun testItOnlyPromisesCommercialUseWhereTheLicenceGrantsIt() {
        assertTrue(songOf(result(license = CCLicense.CC0)).commercialUseAllowed)
        assertTrue(songOf(result(license = CCLicense.PUBLIC_DOMAIN)).commercialUseAllowed)
        assertTrue(songOf(result(license = CCLicense.CC_BY_ND)).commercialUseAllowed)

        assertFalse(songOf(result(license = CCLicense.CC_BY_NC)).commercialUseAllowed)
        assertFalse(songOf(result(license = CCLicense.CC_BY_NC_SA)).commercialUseAllowed)
        // An unrecognised licence is not a grant, so it is not presented as one.
        assertFalse(songOf(result(license = CCLicense.UNKNOWN)).commercialUseAllowed)
    }

    @Test
    fun testItFormatsTheDateAsAMonthAndYear() {
        val song = songOf(result(date = "2021-04-12"))

        assertEquals("Apr 2021", song.dateLabel)
        assertEquals("2021-04-12", song.dateIso)
    }

    @Test
    fun testItKnowsWhenAnUploadHasNoCreatorToCredit() {
        assertTrue(songOf(result(author = "kellee")).hasAuthor)
        // Plenty of Internet Archive items have an empty creator field.
        assertFalse(songOf(result(author = "")).hasAuthor)
        assertFalse(songOf(result(author = "   ")).hasAuthor)
    }

    @Test
    fun testItKeepsEveryServiceInTheRailAndDisablesTheOnesThatDidNotAnswer() {
        val page = pageOf(
            result(service = SearchService.JAMENDO),
            result(service = SearchService.JAMENDO),
            result(service = SearchService.FREESOUND)
        )

        assertEquals(SearchService.values().size, page.facets.size)
        assertEquals(2, page.sourceCount)

        val jamendo = page.facets.first { it.key == "jamendo" }
        assertEquals("Jamendo", jamendo.label)
        assertEquals(2, jamendo.count)
        assertTrue(jamendo.enabled)

        val ccmixter = page.facets.first { it.key == "ccmixter" }
        assertEquals(0, ccmixter.count)
        assertFalse(ccmixter.enabled)
    }

    // A source that is switched off is not searched at all, so it has no place in the rail.
    // Listed, it would sit there greyed out on every search, reading as one that happened to
    // find nothing.
    @Test
    fun testItListsOnlyTheSourcesThatWereSearched() {
        val searched = listOf(SearchService.FREESOUND, SearchService.JAMENDO)
        val page = SearchPage.from("jazz", listOf(result()), searched)

        // Always in the rail's own order, however the engine happened to list them.
        assertEquals(listOf("jamendo", "freesound"), page.facets.map { it.key })
    }

    @Test
    fun testItCountsInWordsThatMatchTheNumber() {
        val one = pageOf(result())
        assertEquals(1, one.resultCount)
        assertEquals("result", one.resultNoun)
        assertEquals("source", one.sourceNoun)

        val several = pageOf(result(), result(service = SearchService.FREESOUND))
        assertEquals("results", several.resultNoun)
        assertEquals("sources", several.sourceNoun)

        assertEquals("results", SearchPage.from("jazz", emptyList()).resultNoun)
    }

    @Test
    fun testItOffersOnlyTheLicencesTheResultsActuallyUse() {
        val page = pageOf(
            result(license = CCLicense.CC_BY_NC),
            result(license = CCLicense.CC0),
            result(license = CCLicense.CC_BY_NC)
        )

        // Listed in licence order rather than in the order they turned up.
        assertEquals(listOf("CC0", "CC BY-NC"), page.licences.map { it.label })
    }

    @Test
    fun testItSizesTheLengthSliderToTheResultsItHas() {
        val page = pageOf(result(duration = 100), result(duration = 292))

        assertTrue(page.length.available)
        assertEquals(90, page.length.floor)
        assertEquals(300, page.length.ceiling)
        assertEquals("1:30 – 5:00", page.length.valueLabel)
    }

    @Test
    fun testItHidesTheTempoSliderWhenNothingReportsABpm() {
        val noTempo = pageOf(result(bpm = 0), result(bpm = 0))
        assertFalse(noTempo.tempo.available)

        val withTempo = pageOf(result(bpm = 96), result(bpm = 112))
        assertTrue(withTempo.tempo.available)
        assertEquals(90, withTempo.tempo.floor)
        assertEquals(120, withTempo.tempo.ceiling)
    }

    @Test
    fun testItAlwaysLeavesTheSlidersSomethingToSlideAlong() {
        // One result, or several of the same length, must not collapse into a zero-width range.
        val page = pageOf(result(duration = 120, bpm = 100))

        assertTrue(page.length.ceiling > page.length.floor)
        assertTrue(page.tempo.ceiling > page.tempo.floor)
    }

    @Test
    fun testItCyclesTheDiscColoursSoALongListStillReads() {
        val page = SearchPage.from("jazz", (1..8).map { result(title = "song $it") })

        assertEquals("disc-1", page.results[0].discClass)
        assertEquals("disc-6", page.results[5].discClass)
        assertEquals("disc-1", page.results[6].discClass)
        assertEquals(listOf(0, 1, 2, 3, 4, 5, 6, 7), page.results.map { it.position })
    }

    @Test
    fun testItCarriesPreviewUrlsOnlyWhenTheServiceExposedOne() {
        val withPreview = songOf(result().copy(previewUrl = URI.create("https://example.org/preview.mp3")))
        assertTrue(withPreview.hasPreview)
        assertEquals("https://example.org/preview.mp3", withPreview.previewUrl)

        val withoutPreview = songOf(result())
        assertFalse(withoutPreview.hasPreview)
        assertEquals(null, withoutPreview.previewUrl)
    }

    @Test
    fun testItCountsResultsPerLicenceAndMarksCommercialOnes() {
        val page = pageOf(
            result(license = CCLicense.CC_BY_NC),
            result(license = CCLicense.CC0),
            result(license = CCLicense.CC_BY_NC)
        )

        val cc0 = page.licences.first { it.key == "CC0" }
        assertEquals(1, cc0.count)
        assertTrue(cc0.commercial)

        val nc = page.licences.first { it.key == "CC_BY_NC" }
        assertEquals(2, nc.count)
        assertFalse(nc.commercial)
    }

    @Test
    fun testItDetectsNonLatinQueriesWithoutFlaggingAccentedLatin() {
        assertTrue(SearchPage.from("辞九门回忆", emptyList()).nonLatinQuery)
        assertTrue(SearchPage.from("恋爱ing", emptyList()).nonLatinQuery)
        assertTrue(SearchPage.from("قران", emptyList()).nonLatinQuery)
        assertTrue(SearchPage.from("музыка", emptyList()).nonLatinQuery)

        assertFalse(SearchPage.from("café", emptyList()).nonLatinQuery)
        assertFalse(SearchPage.from("Znajdź swój blask", emptyList()).nonLatinQuery)
        assertFalse(SearchPage.from("bossa nova", emptyList()).nonLatinQuery)
        assertFalse(SearchPage.from(null, emptyList()).nonLatinQuery)
    }

    @Test
    fun testItOffersAHintWhenResultsComeFromAUrlOrLongDescription() {
        val urlPage = SearchPage.from("https://youtu.be/b0q5pr1xpa0", listOf(result()))
        assertTrue(urlPage.hasQueryHint)
        assertTrue(urlPage.queryHint!!.contains("URLs"))

        val longPage = SearchPage.from("pop instrumental song in 120 bpm cheery", listOf(result()))
        assertTrue(longPage.hasQueryHint)
        assertTrue(longPage.queryHint!!.contains("2–3 keywords"))

        // Short queries and zero-result pages do not show the results hint banner.
        assertFalse(SearchPage.from("bossa nova", listOf(result())).hasQueryHint)
        assertFalse(SearchPage.from("pop instrumental song in 120 bpm cheery", emptyList()).hasQueryHint)
    }
}
