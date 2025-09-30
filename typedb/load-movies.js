import { TypeDBHttpDriver, isApiErrorResponse } from 'typedb-driver-http';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// TypeDB connection configuration
const TYPEDB_ADDRESS = 'http://localhost:1728'; // Using port 1728 as requested
const TYPEDB_USERNAME = 'admin';
const TYPEDB_PASSWORD = 'password';
const DATABASE_NAME = 'movies';

const driver = new TypeDBHttpDriver({
    addresses: [TYPEDB_ADDRESS],
    username: TYPEDB_USERNAME,
    password: TYPEDB_PASSWORD,
});

// Helper function to properly escape strings for TypeQL
function escapeString(str) {
    if (typeof str !== 'string') return str;
    return str
        .replace(/\\/g, '\\\\')  // Escape backslashes first
        .replace(/"/g, '\\"')    // Escape double quotes
        .replace(/'/g, "\\'")    // Escape single quotes
        .replace(/\n/g, '\\n')   // Escape newlines
        .replace(/\r/g, '\\r')   // Escape carriage returns
        .replace(/\t/g, '\\t');  // Escape tabs
}

// Helper function to validate node data
function validateNode(node) {
    if (!node || typeof node !== 'object') {
        throw new Error('Invalid node: must be an object');
    }
    if (!node.labels || !Array.isArray(node.labels) || node.labels.length === 0) {
        throw new Error('Invalid node: missing or empty labels array');
    }
    if (!node.properties || typeof node.properties !== 'object') {
        throw new Error('Invalid node: missing properties object');
    }
    return true;
}

// Helper function to validate relationship data
function validateRelation(rel) {
    if (!rel || typeof rel !== 'object') {
        throw new Error('Invalid relation: must be an object');
    }
    if (!rel.subject_id) {
        throw new Error('Invalid relation: missing subject_id');
    }
    if (!rel.object_id) {
        throw new Error('Invalid relation: missing object_id');
    }
    if (!rel.relation || !rel.relation.type) {
        throw new Error('Invalid relation: missing relation.type');
    }
    return true;
}

async function main() {
    try {
        console.log('🔗 Connecting to TypeDB...');
        
        console.log('📊 Checking if database exists...');
        const databasesRes = await driver.getDatabases();
        if (isApiErrorResponse(databasesRes)) {
            throw new Error(`Failed to get databases: ${databasesRes.err.message}`);
        }
        
        const databaseExists = databasesRes.ok.databases.some(db => db.name === DATABASE_NAME);
        
        if (databaseExists) {
            console.log(`📋 Database '${DATABASE_NAME}' already exists, dropping it...`);
            const deleteRes = await driver.deleteDatabase(DATABASE_NAME);
            if (isApiErrorResponse(deleteRes)) {
                throw new Error(`Failed to delete database: ${deleteRes.err.message}`);
            }
        }
        
        console.log(`🗄️ Creating database '${DATABASE_NAME}'...`);
        const createRes = await driver.createDatabase(DATABASE_NAME);
        if (isApiErrorResponse(createRes)) {
            throw new Error(`Failed to create database: ${createRes.err.message}`);
        }
        
        console.log('📝 Installing schema...');
        // Read and install schema
        const schemaContent = readFileSync(join(__dirname, 'moviedb-schema.tql'), 'utf8');
        const schemaRes = await driver.oneShotQuery(schemaContent, true, DATABASE_NAME, 'schema');
        if (isApiErrorResponse(schemaRes)) {
            throw new Error(`Failed to install schema: ${schemaRes.err.message}`);
        }
        
        console.log('✅ Schema installed successfully!');
        
        console.log('📥 Loading movie data...');
        
        // Load nodes (entities)
        console.log('   Loading movie and person entities...');
        
        let nodesData;
        try {
            nodesData = JSON.parse(readFileSync(join(__dirname, 'moviedb_nodes.json'), 'utf8'));
        } catch (error) {
            throw new Error(`Failed to read or parse moviedb_nodes.json: ${error.message}`);
        }
        
        if (!Array.isArray(nodesData)) {
            throw new Error('moviedb_nodes.json must contain an array');
        }
        
        let loadedMovieCount = 0;
        let loadedPersonCount = 0;
        let skippedCount = 0;
        
        for (const nodeWrapper of nodesData) {
            try {
                if (!nodeWrapper || !nodeWrapper.n) {
                    console.log('   ⚠️ Skipping invalid node wrapper (missing .n property)');
                    skippedCount++;
                    continue;
                }
                
                const node = nodeWrapper.n;
                validateNode(node);
                
                const label = node.labels[0];
                const props = node.properties;
                
                if (label === 'Movie') {
                    if (!props.id || !props.title || props.released === undefined) {
                        console.log(`   ⚠️ Skipping movie with missing required properties: ${JSON.stringify(props)}`);
                        skippedCount++;
                        continue;
                    }
                    
                    let query = `insert $m isa movie, has movie-id "${escapeString(props.id)}", has title "${escapeString(props.title)}", has released ${props.released}`;
                    if (props.tagline) {
                        query += `, has tagline "${escapeString(props.tagline)}"`;
                    }
                    query += ';';
                    
                    const insertRes = await driver.oneShotQuery(query, true, DATABASE_NAME, 'write');
                    if (isApiErrorResponse(insertRes)) {
                        throw new Error(`Failed to insert movie "${props.title}": ${insertRes.err.message}`);
                    }
                    loadedMovieCount++;
                    
                } else if (label === 'Person') {
                    if (!props.id || !props.name) {
                        console.log(`   ⚠️ Skipping person with missing required properties: ${JSON.stringify(props)}`);
                        skippedCount++;
                        continue;
                    }
                    
                    let query = `insert $p isa person, has person-id "${escapeString(props.id)}", has name "${escapeString(props.name)}"`;
                    if (props.born !== undefined && props.born !== null) {
                        query += `, has born ${props.born}`;
                    }
                    query += ';';
                    
                    const insertRes = await driver.oneShotQuery(query, true, DATABASE_NAME, 'write');
                    if (isApiErrorResponse(insertRes)) {
                        throw new Error(`Failed to insert person "${props.name}": ${insertRes.err.message}`);
                    }
                    loadedPersonCount++;
                    
                } else {
                    console.log(`   ⚠️ Skipping unknown entity type: ${label}`);
                    skippedCount++;
                }
            } catch (error) {
                console.log(`   ⚠️ Error processing node, skipping: ${error.message}`);
                skippedCount++;
            }
        }
        
        console.log(`   ✅ Loaded ${loadedMovieCount} movies and ${loadedPersonCount} people (${skippedCount} skipped)`);
        
        // Load relationships
        console.log('   Loading relationships...');
        
        let relationsData;
        try {
            relationsData = JSON.parse(readFileSync(join(__dirname, 'moviedb_relations.json'), 'utf8'));
        } catch (error) {
            throw new Error(`Failed to read or parse moviedb_relations.json: ${error.message}`);
        }
        
        if (!Array.isArray(relationsData)) {
            throw new Error('moviedb_relations.json must contain an array');
        }
        
        let relationCounts = {
            performance: 0,
            direction: 0,
            production: 0,
            writing: 0,
            follows: 0,
            review: 0,
            skipped: 0
        };
        
        for (const rel of relationsData) {
            try {
                validateRelation(rel);
                
                const subjectId = rel.subject_id;
                const objectId = rel.object_id;
                const relation = rel.relation;
                const relType = relation.type;
                const props = relation.properties || {};
                
                switch (relType) {
                    case 'ACTED_IN':
                        if (props.roles && Array.isArray(props.roles) && props.roles.length > 0) {
                            // Create one performance relation per role
                            for (const role of props.roles) {
                                if (!role || typeof role !== 'string') {
                                    console.log(`   ⚠️ Skipping invalid role: ${JSON.stringify(role)}`);
                                    continue;
                                }
                                
                                const query = `
                                    match
                                        $person isa person, has person-id "${escapeString(subjectId)}";
                                        $movie isa movie, has movie-id "${escapeString(objectId)}";
                                    insert
                                        $perf isa performance (actor: $person, movie: $movie), has role-name "${escapeString(role)}";
                                `;
                                const insertRes = await driver.oneShotQuery(query, true, DATABASE_NAME, 'write');
                                if (isApiErrorResponse(insertRes)) {
                                    throw new Error(`Failed to insert performance "${role}": ${insertRes.err.message}`);
                                }
                                relationCounts.performance++;
                            }
                        } else {
                            console.log(`   ⚠️ Skipping ACTED_IN relation with no valid roles`);
                            relationCounts.skipped++;
                        }
                        break;
                        
                    case 'DIRECTED':
                        const directedQuery = `
                            match
                                $person isa person, has person-id "${escapeString(subjectId)}";
                                $movie isa movie, has movie-id "${escapeString(objectId)}";
                            insert
                                $dir isa direction (director: $person, movie: $movie);
                        `;
                        const dirRes = await driver.oneShotQuery(directedQuery, true, DATABASE_NAME, 'write');
                        if (isApiErrorResponse(dirRes)) {
                            throw new Error(`Failed to insert direction: ${dirRes.err.message}`);
                        }
                        relationCounts.direction++;
                        break;
                        
                    case 'PRODUCED':
                        const producedQuery = `
                            match
                                $person isa person, has person-id "${escapeString(subjectId)}";
                                $movie isa movie, has movie-id "${escapeString(objectId)}";
                            insert
                                $prod isa production (producer: $person, movie: $movie);
                        `;
                        const prodRes = await driver.oneShotQuery(producedQuery, true, DATABASE_NAME, 'write');
                        if (isApiErrorResponse(prodRes)) {
                            throw new Error(`Failed to insert production: ${prodRes.err.message}`);
                        }
                        relationCounts.production++;
                        break;
                        
                    case 'WROTE':
                        const wroteQuery = `
                            match
                                $person isa person, has person-id "${escapeString(subjectId)}";
                                $movie isa movie, has movie-id "${escapeString(objectId)}";
                            insert
                                $write isa writing (writer: $person, movie: $movie);
                        `;
                        const writeRes = await driver.oneShotQuery(wroteQuery, true, DATABASE_NAME, 'write');
                        if (isApiErrorResponse(writeRes)) {
                            throw new Error(`Failed to insert writing: ${writeRes.err.message}`);
                        }
                        relationCounts.writing++;
                        break;
                        
                    case 'FOLLOWS':
                        const followsQuery = `
                            match
                                $follower isa person, has person-id "${escapeString(subjectId)}";
                                $followed isa person, has person-id "${escapeString(objectId)}";
                            insert
                                $follow isa follows (follower: $follower, followed: $followed);
                        `;
                        const followRes = await driver.oneShotQuery(followsQuery, true, DATABASE_NAME, 'write');
                        if (isApiErrorResponse(followRes)) {
                            throw new Error(`Failed to insert follows: ${followRes.err.message}`);
                        }
                        relationCounts.follows++;
                        break;
                        
                    case 'REVIEWED':
                        let reviewQuery = `
                            match
                                $person isa person, has person-id "${escapeString(subjectId)}";
                                $movie isa movie, has movie-id "${escapeString(objectId)}";
                            insert
                                $review (reviewer: $person, movie: $movie) isa review`;
                        
                        if (props.rating !== undefined && props.rating !== null) {
                            if (typeof props.rating === 'number') {
                                reviewQuery += `, has rating ${props.rating}`;
                            } else {
                                console.log(`   ⚠️ Invalid rating type for review: ${typeof props.rating}, skipping rating`);
                            }
                        }
                        if (props.summary && typeof props.summary === 'string') {
                            reviewQuery += `, has summary "${escapeString(props.summary)}"`;
                        }
                        reviewQuery += ';';
                        
                        // Fix review query to use correct syntax
                        reviewQuery = reviewQuery.replace(
                            '$review (reviewer: $person, movie: $movie) isa review',
                            '$review isa review (reviewer: $person, movie: $movie)'
                        );
                        
                        const reviewRes = await driver.oneShotQuery(reviewQuery, true, DATABASE_NAME, 'write');
                        if (isApiErrorResponse(reviewRes)) {
                            throw new Error(`Failed to insert review: ${reviewRes.err.message}`);
                        }
                        relationCounts.review++;
                        break;
                        
                    default:
                        console.log(`   ⚠️ Unknown relationship type: ${relType}`);
                        relationCounts.skipped++;
                }
            } catch (error) {
                console.log(`   ⚠️ Error processing relationship, skipping: ${error.message}`);
                relationCounts.skipped++;
            }
        }
        
        console.log(`   ✅ Loaded relationships: ${relationCounts.performance} performances, ${relationCounts.direction} directions, ${relationCounts.production} productions, ${relationCounts.writing} writings, ${relationCounts.follows} follows, ${relationCounts.review} reviews (${relationCounts.skipped} skipped)`);
        
        console.log('✅ Data loaded successfully!');
        
        // Verify the result
        console.log('🔍 Verifying data...');
        
        // Count entities using proper count queries with reduce operator
        async function getCount(entityType) {
            const countRes = await driver.oneShotQuery(
                `match $x isa ${entityType}; reduce $count = count;`,
                false, DATABASE_NAME, 'read'
            );
            if (isApiErrorResponse(countRes)) {
                throw new Error(`Failed to count ${entityType}: ${countRes.err.message}`);
            }
            // Count queries with reduce return a different response format
            if (countRes.ok.answerType === 'conceptRows' && countRes.ok.answers.length > 0) {
                // The count result is in the first answer under the 'count' variable
                const firstAnswer = countRes.ok.answers[0];
                if (firstAnswer && firstAnswer.data && firstAnswer.data.count) {
                    return parseInt(firstAnswer.data.count.value || 0);
                }
            }
            return 0;
        }
        
        const movieCount = await getCount('movie');
        const personCount = await getCount('person');
        const performanceCount = await getCount('performance');
        const directionCount = await getCount('direction');
        const productionCount = await getCount('production');
        const writingCount = await getCount('writing');
        const followsCount = await getCount('follows');
        const reviewCount = await getCount('review');
        
        console.log('\n📈 Database Statistics:');
        console.log(`   Movies: ${movieCount}`);
        console.log(`   People: ${personCount}`);
        console.log(`   Performances: ${performanceCount}`);
        console.log(`   Directions: ${directionCount}`);
        console.log(`   Productions: ${productionCount}`);
        console.log(`   Writings: ${writingCount}`);
        console.log(`   Follows: ${followsCount}`);
        console.log(`   Reviews: ${reviewCount}`);
        
        // Sample query to verify data integrity
        console.log('\n🎬 Sample Data:');
        try {
            const sampleRes = await driver.oneShotQuery(`
                match
                    $m isa movie, has title $title, has released $year;
                limit 3;
                fetch {
                    "title": $title,
                    "year": $year
                };
            `, false, DATABASE_NAME, 'read');
            
            if (isApiErrorResponse(sampleRes)) {
                console.log(`   ⚠️ Could not fetch sample data: ${sampleRes.err.message}`);
            } else if (sampleRes.ok.answerType === 'conceptDocuments') {
                const answers = sampleRes.ok.answers;
                if (answers && answers.length > 0) {
                    for (const movie of answers) {
                        if (movie && movie.title && movie.year) {
                            console.log(`   "${movie.title}" (${movie.year})`);
                        }
                    }
                } else {
                    console.log('   (No movies found in database)');
                }
            } else {
                console.log('   ⚠️ Unexpected response format for sample data query');
            }
        } catch (error) {
            console.log(`   ⚠️ Error fetching sample data: ${error.message}`);
        }
        
        console.log('\n🎉 Movie database loaded and verified successfully!');
        
    } catch (error) {
        console.error('❌ Error:', error.message);
        console.error('Stack trace:', error.stack);
        process.exit(1);
    }
}

main();