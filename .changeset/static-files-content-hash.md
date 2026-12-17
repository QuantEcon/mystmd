---
'myst-cli-utils': minor
---

The files a site build copies (images, linked files, page sources offered for download, logos, widget assets and template files) are named by a hash of their content rather than of their path, modification time and size, so a file keeps its name from one build and checkout to the next until its content changes. Every site's copies are renamed once. The new `hashedFileName` gives a file's name and `hashFileContent` its hash; a file is read in chunks to hash it, and its hash is remembered for its path, modification time and size, so a file referred to many times is read once. A file that can't be read is reported, as one that can't be copied is, rather than thrown.
