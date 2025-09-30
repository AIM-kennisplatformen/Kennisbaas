// Example usage of the database module - Node.js script
import { connect, disconnect, executeReadQuery, isConnected } from './database.js';

/**
 * Example function demonstrating database operations
 */
export async function demonstrateDatabaseUsage() {
  console.log('=== Database Module Demo ===');
  
  try {
    // 1. Connect to database with proper defaults
    console.log('1. Connecting to database...');
    const connectionResult = await connect('http://localhost:1728', 'admin', 'password');
    console.log('Connection result:', connectionResult);
    
    if (!connectionResult.success) {
      console.error('Failed to connect to database');
      return;
    }
    
    // 2. Check connection status
    console.log('2. Connection status:', isConnected());
    
    // 3. Execute a sample read query using the movies database
    console.log('3. Executing sample read query...');
    const queryResult = await executeReadQuery('movies', 'match $m isa movie; limit 5;');
    console.log('Query result:', queryResult);
    
    if (queryResult.success && queryResult.count > 0) {
      console.log(`   Found ${queryResult.count} results of type: ${queryResult.answerType}`);
    }
    
    // 4. Try a count query like in the authoritative example
    console.log('4. Executing count query...');
    const countResult = await executeReadQuery('movies', 'match $m isa movie; reduce $count = count;');
    console.log('Count result:', countResult);
    
    // 5. Try a fetch query for more detailed data
    console.log('5. Executing fetch query...');
    const fetchResult = await executeReadQuery('movies', `
      match
        $m isa movie, has title $title, has released $year;
      limit 3;
      fetch {
        "title": $title,
        "year": $year
      };
    `);
    console.log('Fetch result:', fetchResult);
    
    if (fetchResult.success && fetchResult.data) {
      console.log('   Sample movies:');
      fetchResult.data.forEach((movie, index) => {
        if (movie && movie.title && movie.year) {
          console.log(`   ${index + 1}. "${movie.title}" (${movie.year})`);
        }
      });
    }
    
    // 6. Disconnect from database
    console.log('6. Disconnecting from database...');
    const disconnectionResult = disconnect();
    console.log('Disconnection result:', disconnectionResult);
    
    // 7. Check connection status after disconnect
    console.log('7. Connection status after disconnect:', isConnected());
    
  } catch (error) {
    console.error('Demo failed with error:', error);
    console.error('Stack trace:', error.stack);
  }
}

/**
 * Test different query types and error handling
 */
export async function testQueryTypes() {
  console.log('\n=== Query Types Test ===');
  
  try {
    // Connect first
    const connectionResult = await connect();
    if (!connectionResult.success) {
      console.error('Failed to connect for query tests');
      return;
    }
    
    // Test 1: Match query (conceptRows)
    console.log('Test 1: Match query...');
    const matchResult = await executeReadQuery('movies', 'match $p isa person, has name $name; limit 3;');
    console.log(`   Result: ${matchResult.count} rows, type: ${matchResult.answerType}`);
    
    // Test 2: Fetch query (conceptDocuments)
    console.log('Test 2: Fetch query...');
    const fetchResult = await executeReadQuery('movies', `
      match $p isa person, has name $name;
      limit 2;
      fetch { "name": $name };
    `);
    console.log(`   Result: ${fetchResult.count} documents, type: ${fetchResult.answerType}`);
    
    // Test 3: Count query with reduce
    console.log('Test 3: Count query...');
    const countResult = await executeReadQuery('movies', 'match $p isa person; reduce $count = count;');
    console.log(`   Result: ${countResult.count} rows, type: ${countResult.answerType}`);
    if (countResult.success && countResult.data && countResult.data.length > 0) {
      const firstAnswer = countResult.data[0];
      if (firstAnswer && firstAnswer.data && firstAnswer.data.count) {
        console.log(`   Total persons: ${firstAnswer.data.count.value}`);
      }
    }
    
    // Test 4: Invalid query (INTENTIONAL ERROR TEST - testing error handling)
    console.log('Test 4: Invalid query (INTENTIONAL ERROR TEST)...');
    console.log('   This test deliberately uses invalid TypeQL syntax to verify error handling works correctly.');
    const errorResult = await executeReadQuery('movies', 'invalid query syntax;');
    console.log(`   ✅ Expected error result: ${errorResult.success ? '❌ UNEXPECTED SUCCESS' : '✅ Failed as expected'}`);
    if (!errorResult.success) {
      console.log(`   ✅ Error properly caught and handled`);
    }
    
    // Test 5: Non-existent database (INTENTIONAL ERROR TEST)
    console.log('Test 5: Non-existent database (INTENTIONAL ERROR TEST)...');
    console.log('   This test deliberately tries to access a non-existent database to verify error handling.');
    const noDbResult = await executeReadQuery('nonexistent_db', 'match $x isa entity; limit 1;');
    console.log(`   ✅ Expected error result: ${noDbResult.success ? '❌ UNEXPECTED SUCCESS' : '✅ Failed as expected'}`);
    if (!noDbResult.success) {
      console.log(`   ✅ Database not found error properly caught and handled`);
    }
    
    disconnect();
    
  } catch (error) {
    console.error('Query test failed:', error);
    disconnect();
  }
}

/**
 * Main execution function
 */
async function main() {
  await demonstrateDatabaseUsage();
  await testQueryTypes();
  console.log('\n🎉 Database module testing completed!');
}

// Run the script if this file is executed directly
// Check if this module is the main module being executed
if (import.meta.url.endsWith('/database-example.js') && typeof window === 'undefined') {
  main().catch(console.error);
}