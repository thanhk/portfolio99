---
name: "IG Follow Checker"
description: "A bookmarklet to view your Instagram follower statistics"
tech: "Javascript"
---

## Project Overview

This first started as an idea because my girlfriend wanted to check who hasn't followed her back or unfollowed her on Instagram. There were some popular services for this, but I'm guessing Meta/Instagram cut off access to their APIs. After digging around a bit, I found a lot of solutions requiring the user to paste in some javascript code into the devtools console.

However, it is not easy for a non-technical person to run these scripts. I thought it would be a lot nicer to convert it into a bookmarklet and have some UI that displays the results.


## Features

- Simple one-click run
- Modal UI
- Tabs for various follower/following comparisons
- See who unfollowed you since your last check
- Search results, and hide people you don't expect to follow back
- Checks your own account, or any profile you can view
- Copy list as JSON, string list
- Export to CSV


### Demo

**Step 1: Login to Instagram and click on the bookmarklet**

![Picture of the bookmarklet in bookmark bar](/assets/ig-follow-checker-demo-1.png)

**Step 2: The script runs...**

![Picture of the bookmarklet retrieving followers](/assets/ig-follow-checker-demo-2.png)

**Step 3: Done!**

![Picture of the results, tabs, and export options](/assets/ig-follow-checker-demo-3.png)


## How to Use

1. **Drag the bookmarklet** to your bookmarks bar
2. **Open Instagram** and log in to your account
3. **Navigate to any Instagram profile** (or stay on your feed)
4. **Click the bookmarklet** in your bookmarks bar
5. **Wait for loading:** The script will fetch your followers and following lists
6. **View results:** A modal will appear showing:
   - Who doesn't follow you back
   - Who you don't follow back
   - Who unfollowed since your last check
   - All followers/following lists
7. **Export data** (optional): Use the copy/download buttons to save results as JSON or CSV
8. **Search other users:** Click "Change user" to analyze any public Instagram account


## Security & Privacy

**Privacy:** This bookmarklet/JavaScript runs entirely in your browser - no data is sent to anyone but Instagram. Your last follower list and settings are saved only in your browser, to spot unfollowers. View the source code by visiting the GitHub link.

**Permissions needed:** You must be logged into Instagram for this to work, as it uses your existing session to fetch your follower data.


## Technical Details

This code uses Instagram's friendships API to fetch the followers and following list and compares them into some useful lists. I found the source code on some Stack Overflow post, which just had the user scraping logic. I improved the code, converted it to a bookmarklet, and added some useful features.


## Script Overview

Here's a breakdown of the bookmarklet's operations:

1. **Gets your Instagram username:** Uses the profile you're viewing, or your own account anywhere else on Instagram
2. **Fetches user ID:** Loads the Instagram profile page and reads the user ID from it
3. **Retrieves followers:** Uses Instagram's friendships API to fetch your complete followers list, one page at a time
4. **Retrieves following:** Uses the same API to fetch your complete following list, at the same time as followers
5. **Compares lists:** Performs set operations to find:
   - People who don't follow you back
   - People you don't follow back
   - People who unfollowed since your last check
6. **Displays results:** Creates a modal overlay with tabs to browse different lists
7. **Provides export options:** Allows downloading data as CSV or copying as JSON/text

**Rate limiting:** The code spaces out requests for each list by at least 400ms, and waits when Instagram asks it to slow down, to avoid overwhelming Instagram's servers.


## Limitations

- **Instagram's terms:** This bookmarklet uses Instagram's internal APIs, which may change without notice
- **Rate limits:** Instagram may limit how quickly you can fetch data
- **Private accounts:** You can only see followers/following for accounts you have permission to view
- **API changes:** Instagram occasionally changes or removes these endpoints, which may break the bookmarklet until updated


### Challenges

- Displaying information without user needing to open devtools
- Sharing bookmarklet in a drag & drop format
- Building trust: Distributing JavaScript that is safe for users to run

### Solutions

- Modal UI, never requiring the devtools to be opened
- React workaround for bookmarklet drag-and-drop
- Comprehensive documentation with security explanations and code transparency

