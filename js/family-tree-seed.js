/* Relationship links read from the family diagram and mapped to validated CSV SOURCE_ROW values.
   This file contains no names or private member data. */
window.FAMILY_TREE_RELATIONSHIP_SEED = Object.freeze({
    spousePairs: [
        [2, 3], [29, 30], [47, 48], [91, 92],
        [4, 5], [18, 19], [25, 26], [31, 32], [43, 44],
        [64, 65], [59, 60], [49, 50], [69, 70],
        [84, 85], [76, 77], [80, 81]
    ],
    parentGroups: [
        [2, 3, [4, 18, 25]],
        [4, 5, [6, 7, 10, 11, 14, 15]],
        [18, 19, [20, 21, 24]],
        [25, 26, [27, 28]],
        [30, 29, [31, 43]],
        [43, 44, [45, 46]],
        [31, 32, [33, 37, 38, 42]],
        [47, 48, [49, 59, 64, 69]],
        [64, 65, [66, 67, 68]],
        [59, 60, [61, 62, 63]],
        [50, 49, [51, 52, 56, 57, 58]],
        [70, 69, [71, 72]],
        [84, 85, [86, 87, 88]],
        [76, 77, [78, 79]],
        [80, 81, [82, 83]],
        [92, 91, [93, 94, 95, 96]]
    ],
    unresolved: {
        branch4ParentRows: [73, 74, 75, 89, 90],
        missingDiagramParents: [34, 53, 54, 55, 97, 98]
    }
});
